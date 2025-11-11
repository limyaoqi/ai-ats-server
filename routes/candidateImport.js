const express = require("express");
const { v4: uuidv4 } = require("uuid");
const fs = require("fs").promises;
const path = require("path");
const { google } = require("googleapis");
const Candidate = require("../models/Candidate");
const FileParserService = require("../services/fileParserService");
const { authenticateToken, requireUser } = require("../middleware/auth");
const {
  uploadBulkCandidates,
  handleUploadError,
} = require("../middleware/upload");

const router = express.Router();

// All routes require authentication
router.use(authenticateToken);
router.use(requireUser);

// Store for tracking import progress (in production, use Redis or database)
const importProgress = new Map();

/**
 * Extract spreadsheet ID from Google Sheets URL
 * @param {string} url - Google Sheets URL
 * @returns {string|null} - Spreadsheet ID or null if invalid
 */
function extractSpreadsheetId(url) {
  const match = url.match(/\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : null;
}

/**
 * Import data from Google Sheets
 * @param {string} spreadsheetId - Google Sheets spreadsheet ID
 * @param {string} sheetName - Name of the sheet to import
 * @param {object} serviceAccount - Service account credentials
 * @returns {Promise<object>} - Import result
 */
async function importFromGoogleSheets(
  spreadsheetId,
  sheetName,
  serviceAccount
) {
  try {
    // Create JWT client for authentication
    const jwtClient = new google.auth.JWT(
      serviceAccount.client_email,
      null,
      serviceAccount.private_key,
      ["https://www.googleapis.com/auth/spreadsheets.readonly"]
    );

    // Initialize Google Sheets API
    const sheets = google.sheets({ version: "v4", auth: jwtClient });

    // Get spreadsheet data
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: sheetName,
    });

    const rows = response.data.values;
    if (!rows || rows.length === 0) {
      throw new Error("No data found in the specified sheet");
    }

    // First row contains headers
    const headers = rows[0];
    const dataRows = rows.slice(1);

    // Convert to array of objects
    const parsedData = dataRows.map((row, index) => {
      const rowData = {};
      headers.forEach((header, colIndex) => {
        if (header && typeof header === "string") {
          rowData[header.trim()] = row[colIndex] || "";
        }
      });
      rowData._rowIndex = index + 2; // +2 because we start from row 2 (after header)
      return rowData;
    });

    return {
      success: true,
      data: parsedData,
      headers: headers
        .filter((h) => h && typeof h === "string")
        .map((h) => h.trim()),
      totalRows: parsedData.length,
    };
  } catch (error) {
    console.error("Error importing from Google Sheets:", error);
    return {
      success: false,
      error: error.message,
    };
  }
}

/**
 * Upload and preview candidates from Excel/CSV file
 */
router.post(
  "/upload",
  uploadBulkCandidates.single("file"),
  handleUploadError,
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "No file uploaded",
        });
      }

      const { originalname, filename, path: filePath } = req.file;

      // Parse the file
      const parseResult = await FileParserService.parseFile(
        filePath,
        originalname
      );

      if (!parseResult.success) {
        // Clean up uploaded file
        await fs.unlink(filePath);
        return res.status(400).json({
          success: false,
          message: "Failed to parse file",
          error: parseResult.error,
        });
      }

      // Get suggested field mapping
      const mappingSuggestions = FileParserService.suggestFieldMapping(
        parseResult.headers
      );

      // Map data to candidate schema with default mapping
      const mappedCandidates = FileParserService.mapToCandidateSchema(
        parseResult.data
      );

      // Validate candidates
      const validation = FileParserService.validateCandidates(mappedCandidates);

      // Check for existing emails in database
      const emails = validation.valid.map((c) => c.email).filter(Boolean);
      const existingCandidates = await Candidate.find({
        email: { $in: emails },
      }).select("email name");

      const existingEmails = new Set(existingCandidates.map((c) => c.email));

      // Mark candidates with existing emails
      validation.valid.forEach((candidate) => {
        if (existingEmails.has(candidate.email)) {
          candidate._existsInDatabase = true;
        }
      });

      const existingCount = validation.valid.filter(
        (c) => c._existsInDatabase
      ).length;

      // Generate preview ID for this upload session
      const previewId = uuidv4();

      // Store preview data temporarily (clean up after 1 hour)
      const previewData = {
        filename: originalname,
        filePath,
        uploadedBy: req.user._id,
        uploadedAt: new Date(),
        parseResult,
        mappingSuggestions,
        validation,
        existingEmails: Array.from(existingEmails),
        summary: {
          ...validation.summary,
          existing: existingCount,
          newCandidates: validation.valid.length - existingCount,
        },
      };

      importProgress.set(previewId, previewData);

      // Clean up after 1 hour
      setTimeout(() => {
        importProgress.delete(previewId);
        fs.unlink(filePath).catch(console.error);
      }, 60 * 60 * 1000);

      res.json({
        success: true,
        message: "File uploaded and parsed successfully",
        data: {
          previewId,
          filename: originalname,
          headers: parseResult.headers,
          mappingSuggestions,
          summary: previewData.summary,
          preview: {
            valid: validation.valid.slice(0, 10), // First 10 valid records for preview
            invalid: validation.invalid.slice(0, 5), // First 5 invalid records
          },
          existingCandidates: existingCandidates.map((c) => ({
            email: c.email,
            name: c.name,
          })),
        },
      });
    } catch (error) {
      console.error("Error uploading candidates file:", error);

      // Clean up uploaded file on error
      if (req.file) {
        await fs.unlink(req.file.path).catch(console.error);
      }

      res.status(500).json({
        success: false,
        message: "Error processing file upload",
        error: error.message,
      });
    }
  }
);

/**
 * Get import preview data
 */
router.get("/preview/:previewId", async (req, res) => {
  try {
    const { previewId } = req.params;
    const previewData = importProgress.get(previewId);

    if (!previewData) {
      return res.status(404).json({
        success: false,
        message: "Preview data not found or expired",
      });
    }

    // Check if user owns this preview
    if (previewData.uploadedBy.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    res.json({
      success: true,
      data: {
        filename: previewData.filename,
        headers: previewData.parseResult.headers,
        mappingSuggestions: previewData.mappingSuggestions,
        summary: previewData.summary,
        candidates: {
          valid: previewData.validation.valid,
          invalid: previewData.validation.invalid,
        },
      },
    });
  } catch (error) {
    console.error("Error getting preview data:", error);
    res.status(500).json({
      success: false,
      message: "Error retrieving preview data",
      error: error.message,
    });
  }
});

/**
 * Confirm and import candidates
 */
router.post("/confirm/:previewId", async (req, res) => {
  try {
    const { previewId } = req.params;
    const {
      skipExisting = true,
      updateExisting = false,
      customMapping = null,
    } = req.body;

    console.log('🎯 Confirm import request:', {
      previewId,
      skipExisting,
      updateExisting,
      hasCustomMapping: !!customMapping
    });

    const previewData = importProgress.get(previewId);

    if (!previewData) {
      return res.status(404).json({
        success: false,
        message: "Preview data not found or expired",
      });
    }

    console.log('📋 Preview data found:', {
      filename: previewData.filename,
      totalValid: previewData.validation.valid.length,
      totalInvalid: previewData.validation.invalid.length,
      summary: previewData.summary
    });

    // Check if user owns this preview
    if (previewData.uploadedBy.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    // Re-map data if custom mapping provided
    let candidates = previewData.validation.valid;
    if (customMapping) {
      candidates = FileParserService.mapToCandidateSchema(
        previewData.parseResult.data,
        customMapping
      );
      const revalidation = FileParserService.validateCandidates(candidates);
      candidates = revalidation.valid;
    }

    // Generate batch ID for this import
    const batchId = uuidv4();
    const importResults = {
      batchId,
      imported: [],
      updated: [],
      skipped: [],
      errors: [],
    };

    // Process each candidate
    console.log('🔍 Processing candidates:', {
      total: candidates.length,
      skipExisting,
      updateExisting,
      sampleCandidate: candidates[0]
    });

    for (const candidateData of candidates) {
      try {
        console.log('📝 Processing candidate:', {
          name: candidateData.name,
          email: candidateData.email,
          position: candidateData.position
        });

        // Check if candidate exists
        const existingCandidate = await Candidate.findOne({
          email: candidateData.email,
        });

        console.log('🔎 Existing candidate check:', {
          email: candidateData.email,
          exists: !!existingCandidate,
          skipExisting,
          updateExisting
        });

        if (existingCandidate) {
          if (skipExisting) {
            console.log('⏭️ Skipping existing candidate:', candidateData.email);
            importResults.skipped.push({
              email: candidateData.email,
              name: candidateData.name,
              reason: "Already exists",
            });
            continue;
          } else if (updateExisting) {
            // Update existing candidate
            Object.keys(candidateData).forEach((key) => {
              if (key !== "email" && candidateData[key]) {
                existingCandidate[key] = candidateData[key];
              }
            });

            existingCandidate.importBatchId = batchId;
            existingCandidate.importDate = new Date();
            existingCandidate.updatedBy = req.user.email;

            await existingCandidate.addTimelineEvent(
              `Updated via bulk import (Batch: ${batchId})`,
              "info",
              `Updated by ${req.user.firstName} ${req.user.lastName}`
            );

            importResults.updated.push({
              id: existingCandidate._id,
              email: existingCandidate.email,
              name: existingCandidate.name,
            });
            continue;
          }
        }

        // Create new candidate
        console.log('✨ Creating new candidate:', candidateData);
        const newCandidate = new Candidate({
          ...candidateData,
          importBatchId: batchId,
          importDate: new Date(),
          updatedBy: req.user.email,
          appliedDate: new Date(),
        });

        console.log('💾 Saving candidate to database...');
        await newCandidate.save();
        console.log('✅ Candidate saved successfully:', newCandidate._id);

        await newCandidate.addTimelineEvent(
          `Imported via bulk upload (Batch: ${batchId})`,
          "success",
          `Imported by ${req.user.firstName} ${req.user.lastName}`
        );

        importResults.imported.push({
          id: newCandidate._id,
          email: newCandidate.email,
          name: newCandidate.name,
        });
      } catch (error) {
        console.error(
          `❌ Error processing candidate ${candidateData.email}:`,
          error
        );
        importResults.errors.push({
          email: candidateData.email,
          name: candidateData.name,
          error: error.message,
        });
      }
    }

    console.log('📊 Import results:', {
      total: candidates.length,
      imported: importResults.imported.length,
      updated: importResults.updated.length,
      skipped: importResults.skipped.length,
      errors: importResults.errors.length,
      details: importResults
    });

    // Clean up preview data and file
    importProgress.delete(previewId);
    await fs.unlink(previewData.filePath).catch(console.error);

    res.json({
      success: true,
      message: "Candidates imported successfully",
      data: {
        batchId,
        summary: {
          total: candidates.length,
          imported: importResults.imported.length,
          updated: importResults.updated.length,
          skipped: importResults.skipped.length,
          errors: importResults.errors.length,
        },
        results: importResults,
      },
    });
  } catch (error) {
    console.error("Error confirming import:", error);
    res.status(500).json({
      success: false,
      message: "Error importing candidates",
      error: error.message,
    });
  }
});

/**
 * Get import history
 */
router.get("/history", async (req, res) => {
  try {
    const { page = 1, limit = 10 } = req.query;

    // Get candidates imported via bulk upload
    const candidates = await Candidate.find({
      dataSource: "bulk_upload",
      importBatchId: { $exists: true },
    })
      .select("name email importBatchId importDate updatedBy")
      .sort({ importDate: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);

    // Group by batch ID
    const batches = {};
    candidates.forEach((candidate) => {
      const batchId = candidate.importBatchId;
      if (!batches[batchId]) {
        batches[batchId] = {
          batchId,
          importDate: candidate.importDate,
          importedBy: candidate.updatedBy,
          candidates: [],
        };
      }
      batches[batchId].candidates.push({
        id: candidate._id,
        name: candidate.name,
        email: candidate.email,
      });
    });

    const batchList = Object.values(batches).map((batch) => ({
      ...batch,
      count: batch.candidates.length,
    }));

    const total = await Candidate.countDocuments({
      dataSource: "bulk_upload",
      importBatchId: { $exists: true },
    });

    res.json({
      success: true,
      data: {
        batches: batchList,
        pagination: {
          current: parseInt(page),
          pages: Math.ceil(total / limit),
          total,
          limit: parseInt(limit),
        },
      },
    });
  } catch (error) {
    console.error("Error getting import history:", error);
    res.status(500).json({
      success: false,
      message: "Error retrieving import history",
      error: error.message,
    });
  }
});

/**
 * Delete import batch
 */
router.delete("/batch/:batchId", async (req, res) => {
  try {
    const { batchId } = req.params;

    // Find candidates in this batch
    const candidates = await Candidate.find({ importBatchId: batchId });

    if (candidates.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Import batch not found",
      });
    }

    // Delete all candidates in this batch
    await Candidate.deleteMany({ importBatchId: batchId });

    res.json({
      success: true,
      message: `Deleted ${candidates.length} candidates from batch ${batchId}`,
      data: {
        deletedCount: candidates.length,
        batchId,
      },
    });
  } catch (error) {
    console.error("Error deleting import batch:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting import batch",
      error: error.message,
    });
  }
});

/**
 * Import candidates from Google Sheets
 */
router.post("/google-sheets", async (req, res) => {
  try {
    const { spreadsheetUrl, sheetName, serviceAccount } = req.body;

    if (!spreadsheetUrl || !serviceAccount) {
      return res.status(400).json({
        success: false,
        message: "Spreadsheet URL and service account credentials are required",
      });
    }

    // Extract spreadsheet ID from URL
    const spreadsheetId = extractSpreadsheetId(spreadsheetUrl);
    if (!spreadsheetId) {
      return res.status(400).json({
        success: false,
        message: "Invalid Google Sheets URL",
      });
    }

    // Import Google Sheets data
    const importResult = await importFromGoogleSheets(
      spreadsheetId,
      sheetName || "Sheet1",
      serviceAccount
    );

    if (!importResult.success) {
      return res.status(400).json({
        success: false,
        message: importResult.error,
      });
    }

    // Map data to candidate schema
    const mappedCandidates = FileParserService.mapToCandidateSchema(
      importResult.data
    );

    // Validate candidates
    const validation = FileParserService.validateCandidates(mappedCandidates);

    // Check for existing emails in database
    const emails = validation.valid.map((c) => c.email).filter(Boolean);
    const existingCandidates = await Candidate.find({
      email: { $in: emails },
    }).select("email name");

    const existingEmails = new Set(existingCandidates.map((c) => c.email));

    // Mark candidates with existing emails
    validation.valid.forEach((candidate) => {
      if (existingEmails.has(candidate.email)) {
        candidate._existsInDatabase = true;
      }
    });

    const existingCount = validation.valid.filter(
      (c) => c._existsInDatabase
    ).length;

    res.json({
      success: true,
      message: "Google Sheets data imported successfully",
      data: {
        imported: validation.valid,
        invalid: validation.invalid,
        skipped: existingCandidates.map((c) => ({
          email: c.email,
          name: c.name,
        })),
        summary: {
          ...validation.summary,
          existing: existingCount,
          newCandidates: validation.valid.length - existingCount,
        },
      },
    });
  } catch (error) {
    console.error("Error importing from Google Sheets:", error);
    res.status(500).json({
      success: false,
      message: "Error importing from Google Sheets",
      error: error.message,
    });
  }
});

module.exports = router;
