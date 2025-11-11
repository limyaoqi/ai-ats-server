const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const pdfParse = require("pdf-parse");
const mammoth = require("mammoth");
const { body, validationResult } = require("express-validator");
const Candidate = require("../models/Candidate");
const geminiService = require("../services/geminiService");

const router = express.Router();

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = "uploads/resumes";
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(
      null,
      file.fieldname + "-" + uniqueSuffix + path.extname(file.originalname)
    );
  },
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ];

  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(
      new Error("Invalid file type. Only PDF and Word documents are allowed."),
      false
    );
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
});

// Configure multer for bulk uploads
const bulkUpload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit per file
    files: 50, // Maximum 50 files at once
  },
});

// Upload resume file
router.post("/upload", upload.single("resume"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "No file uploaded",
      });
    }

    const fileInfo = {
      filename: req.file.filename,
      originalname: req.file.originalname,
      mimetype: req.file.mimetype,
      size: req.file.size,
      path: req.file.path,
    };

    // If candidateId is provided, update the candidate
    if (req.body.candidateId) {
      const candidate = await Candidate.findById(req.body.candidateId);
      if (candidate) {
        candidate.resumeFile = fileInfo;
        await candidate.save();
      }
    }

    res.json({
      success: true,
      message: "Resume uploaded successfully",
      data: {
        fileId: req.file.filename,
        ...fileInfo,
      },
    });
  } catch (error) {
    console.error("Error uploading resume:", error);
    res.status(500).json({
      success: false,
      message: "Error uploading resume",
      error: error.message,
    });
  }
});

// Bulk upload resumes from folder
router.post(
  "/bulk-upload",
  bulkUpload.array("resumes", 50),
  async (req, res) => {
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({
          success: false,
          message: "No files uploaded",
        });
      }

      const results = {
        processed: 0,
        created: 0,
        updated: 0,
        duplicates: [],
        errors: [],
        candidates: [],
      };

      // Process each file
      for (const file of req.files) {
        try {
          results.processed++;

          const resumePath = file.path;
          const fileExtension = path.extname(file.originalname).toLowerCase();
          let extractedText = "";

          // Extract text from file
          try {
            if (fileExtension === ".pdf") {
              const dataBuffer = fs.readFileSync(resumePath);
              const pdfData = await pdfParse(dataBuffer);
              extractedText = pdfData.text;
            } else if (fileExtension === ".docx") {
              const result = await mammoth.extractRawText({ path: resumePath });
              extractedText = result.value;
            } else if (fileExtension === ".txt") {
              extractedText = fs.readFileSync(resumePath, "utf8");
            } else {
              throw new Error("Unsupported file format");
            }
          } catch (parseError) {
            results.errors.push({
              filename: file.originalname,
              error: `Error parsing file: ${parseError.message}`,
            });
            continue;
          }

          if (!extractedText.trim()) {
            results.errors.push({
              filename: file.originalname,
              error: "Resume file appears to be empty",
            });
            continue;
          }

          // Parse with Gemini AI
          const parseResult = await geminiService.parseResume(extractedText);

          if (!parseResult.success) {
            results.errors.push({
              filename: file.originalname,
              error: `AI parsing failed: ${parseResult.error}`,
            });
            continue;
          }

          const parsedData = parseResult.data;

          // Check for duplicate email
          if (parsedData.email) {
            const existingCandidate = await Candidate.findOne({
              email: parsedData.email,
            });

            if (existingCandidate) {
              // Add to duplicates list for user decision
              results.duplicates.push({
                filename: file.originalname,
                email: parsedData.email,
                candidateId: existingCandidate._id,
                candidateName: existingCandidate.name,
                existingVersions: existingCandidate.resumeVersions.length,
                newParsedData: parsedData,
                fileInfo: {
                  filename: file.filename,
                  originalname: file.originalname,
                  mimetype: file.mimetype,
                  size: file.size,
                  path: file.path,
                },
              });
              continue;
            }
          }

          // Create new candidate
          const candidateData = {
            name: parsedData.name || "Unknown",
            email: parsedData.email || "",
            phone: parsedData.phone || "",
            location: parsedData.location || "",
            position: parsedData.position || "Unknown Position",
            skills: parsedData.skills || [],
            experience: parsedData.experience || "",
            summary: parsedData.summary || "",
            expectedSalary: parsedData.expectedSalary || "",
            availability: parsedData.availability || "",
            linkedinUrl: parsedData.linkedinUrl || "",
            portfolioUrl: parsedData.portfolioUrl || "",
            resumeFile: {
              filename: file.filename,
              originalname: file.originalname,
              mimetype: file.mimetype,
              size: file.size,
              path: file.path,
            },
            resumeParsedData: parsedData,
            resumeVersions: [
              {
                version: 1,
                filename: file.filename,
                originalname: file.originalname,
                uploadDate: new Date(),
                parsedData: parsedData,
                isActive: true,
              },
            ],
            currentVersion: 1,
            education: parsedData.education || [],
            workHistory: parsedData.workHistory || [],
            status: "active",
            source: "bulk_upload",
            timeline: [
              {
                event: `Resume uploaded via bulk upload: ${file.originalname}`,
                type: "info",
                date: new Date(),
              },
            ],
          };

          const candidate = new Candidate(candidateData);
          await candidate.save();

          results.created++;
          results.candidates.push({
            id: candidate._id,
            name: candidate.name,
            email: candidate.email,
            filename: file.originalname,
          });
        } catch (error) {
          results.errors.push({
            filename: file.originalname,
            error: error.message,
          });
        }
      }

      res.json({
        success: true,
        message: `Bulk upload completed. Processed ${results.processed} files.`,
        data: results,
      });
    } catch (error) {
      console.error("Error in bulk upload:", error);
      res.status(500).json({
        success: false,
        message: "Error processing bulk upload",
        error: error.message,
      });
    }
  }
);

// Handle duplicate resolution for bulk upload
router.post("/resolve-duplicate", async (req, res) => {
  try {
    const { candidateId, action, fileInfo, parsedData } = req.body;

    if (!candidateId || !action || !fileInfo || !parsedData) {
      return res.status(400).json({
        success: false,
        message:
          "Missing required fields: candidateId, action, fileInfo, parsedData",
      });
    }

    const candidate = await Candidate.findById(candidateId);
    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "Candidate not found",
      });
    }

    if (action === "overwrite") {
      // Add new version to existing candidate
      await candidate.addResumeVersion(
        fileInfo.filename,
        fileInfo.originalname,
        parsedData
      );

      // Update candidate data with new parsed information
      candidate.name = parsedData.name || candidate.name;
      candidate.phone = parsedData.phone || candidate.phone;
      candidate.location = parsedData.location || candidate.location;
      candidate.position = parsedData.position || candidate.position;
      candidate.skills = parsedData.skills || candidate.skills;
      candidate.experience = parsedData.experience || candidate.experience;
      candidate.summary = parsedData.summary || candidate.summary;
      candidate.expectedSalary =
        parsedData.expectedSalary || candidate.expectedSalary;
      candidate.availability =
        parsedData.availability || candidate.availability;
      candidate.linkedinUrl = parsedData.linkedinUrl || candidate.linkedinUrl;
      candidate.portfolioUrl =
        parsedData.portfolioUrl || candidate.portfolioUrl;
      candidate.education = parsedData.education || candidate.education;
      candidate.workHistory = parsedData.workHistory || candidate.workHistory;
      candidate.resumeParsedData = parsedData;

      await candidate.save();

      res.json({
        success: true,
        message: `New resume version added to candidate: ${candidate.name}`,
        data: {
          candidateId: candidate._id,
          newVersion: candidate.currentVersion,
          totalVersions: candidate.resumeVersions.length,
        },
      });
    } else if (action === "skip") {
      // Delete the uploaded file since we're skipping
      if (fs.existsSync(fileInfo.path)) {
        fs.unlinkSync(fileInfo.path);
      }

      res.json({
        success: true,
        message: "Duplicate skipped and file removed",
        data: {
          candidateId: candidate._id,
          action: "skipped",
        },
      });
    } else {
      return res.status(400).json({
        success: false,
        message: "Invalid action. Must be 'overwrite' or 'skip'",
      });
    }
  } catch (error) {
    console.error("Error resolving duplicate:", error);
    res.status(500).json({
      success: false,
      message: "Error resolving duplicate",
      error: error.message,
    });
  }
});

// Parse resume content from file upload and create candidate
router.post("/parse", upload.single("resume"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "No resume file uploaded",
      });
    }

    const resumePath = req.file.path;
    const fileExtension = path.extname(req.file.originalname).toLowerCase();
    let extractedText = "";

    try {
      if (fileExtension === ".pdf") {
        const dataBuffer = fs.readFileSync(resumePath);
        const pdfData = await pdfParse(dataBuffer);
        extractedText = pdfData.text;
      } else if (fileExtension === ".docx") {
        const result = await mammoth.extractRawText({ path: resumePath });
        extractedText = result.value;
      } else if (fileExtension === ".txt") {
        extractedText = fs.readFileSync(resumePath, "utf8");
      } else {
        throw new Error("Unsupported file format");
      }
    } catch (parseError) {
      console.error("Error parsing file:", parseError);
      return res.status(400).json({
        success: false,
        message: "Error parsing resume file",
        error: parseError.message,
      });
    }

    if (!extractedText.trim()) {
      return res.status(400).json({
        success: false,
        message: "Resume file appears to be empty",
      });
    }

    // 🔥 Use Gemini to parse
    const parseResult = await geminiService.parseResume(extractedText);

    if (!parseResult.success) {
      return res.status(500).json({
        success: false,
        message: "Failed to parse resume with AI",
        error: parseResult.error,
      });
    }

    const parsedData = parseResult.data;

    // Check for duplicate email
    if (parsedData.email) {
      const existingCandidate = await Candidate.findOne({
        email: parsedData.email,
      });
      if (existingCandidate) {
        return res.status(200).json({
          success: false,
          message: "Candidate with this email already exists",
          candidateId: existingCandidate._id,
          candidateName: existingCandidate.name,
          existingVersions: existingCandidate.resumeVersions.length,
          askOverwrite: true,
          fileInfo: {
            filename: req.file.filename,
            originalname: req.file.originalname,
            mimetype: req.file.mimetype,
            size: req.file.size,
            path: req.file.path,
          },
          parsedData: parsedData,
        });
      }
    }

    // Build candidate object
    const candidateData = {
      // ✅ Basic Info
      name: parsedData.name || "Unknown",
      email: parsedData.email || "", // careful with required+unique
      phone: parsedData.phone || "",
      location: parsedData.location || "",

      // ✅ Professional Info
      position: parsedData.position || "Unknown Position",
      skills: parsedData.skills || [],
      experience: parsedData.experience || "",
      summary: parsedData.summary || "",
      expectedSalary: parsedData.expectedSalary || "",
      availability: parsedData.availability || "",
      category: parsedData.category || "",
      tags: parsedData.tags || [],

      // ✅ Socials
      linkedinUrl: parsedData.linkedinUrl || "",
      portfolioUrl: parsedData.portfolioUrl || "",

      // ✅ Resume Info
      resumeFile: {
        filename: req.file.filename,
        originalname: req.file.originalname,
        mimetype: req.file.mimetype,
        size: req.file.size,
        path: req.file.path,
      },
      resumeParsedData: parsedData, // keep full AI JSON snapshot

      // ✅ Resume Versions
      resumeVersions: [
        {
          version: 1,
          filename: req.file.filename,
          originalname: req.file.originalname,
          uploadDate: new Date(),
          parsedData: parsedData,
          isActive: true,
        },
      ],
      currentVersion: 1,

      // ✅ Education & Work
      education: parsedData.education || [],
      workHistory: parsedData.workHistory || [],

      // ✅ Application Status
      status: "active",
      source: "website",

      // ✅ Timeline
      timeline: [
        {
          event: "Resume uploaded & parsed with Gemini AI",
          type: "info",
          date: new Date(),
        },
      ],
    };

    // Save candidate
    const candidate = new Candidate(candidateData);
    await candidate.save();

    res.json({
      success: true,
      message: "Resume parsed and candidate created successfully (AI)",
      data: candidate,
      rawText: extractedText,
    });
  } catch (error) {
    console.error("AI parsing error:", error);
    res.status(500).json({
      success: false,
      message: "Error parsing resume with AI",
      error: error.message,
    });
  }
});

// Get resume file
router.get("/file/:filename", (req, res) => {
  try {
    const filename = req.params.filename;
    const filePath = path.join("uploads/resumes", filename);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({
        success: false,
        message: "File not found",
      });
    }

    res.sendFile(path.resolve(filePath));
  } catch (error) {
    console.error("Error serving resume file:", error);
    res.status(500).json({
      success: false,
      message: "Error serving file",
      error: error.message,
    });
  }
});

// Delete resume file
router.delete("/file/:filename", async (req, res) => {
  try {
    const filename = req.params.filename;
    const filePath = path.join("uploads/resumes", filename);

    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    // Remove from candidate record if exists
    await Candidate.updateMany(
      { "resumeFile.filename": filename },
      { $unset: { resumeFile: 1 } }
    );

    res.json({
      success: true,
      message: "Resume file deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting resume file:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting file",
      error: error.message,
    });
  }
});

// Parse resume text into structured data
// function parseResumeText(text) {
//   const parsed = {
//     name: "",
//     email: "",
//     phone: "",
//     skills: [],
//     experience: "",
//     education: [],
//     summary: "",
//   };

//   // Extract email
//   const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/;
//   const emailMatch = text.match(emailRegex);
//   if (emailMatch) {
//     parsed.email = emailMatch[0];
//   }

//   // Extract phone number
//   const phoneRegex = /(\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/;
//   const phoneMatch = text.match(phoneRegex);
//   if (phoneMatch) {
//     parsed.phone = phoneMatch[0];
//   }

//   // Extract name (simple heuristic - first line that looks like a name)
//   const lines = text.split("\n");
//   for (const line of lines) {
//     const trimmed = line.trim();
//     if (
//       trimmed.length > 2 &&
//       trimmed.length < 50 &&
//       /^[A-Za-z\s]+$/.test(trimmed) &&
//       !trimmed.includes("@") &&
//       trimmed.split(" ").length >= 2
//     ) {
//       parsed.name = trimmed;
//       break;
//     }
//   }

//   // Extract skills (look for common programming languages and technologies)
//   const skillKeywords = [
//     "JavaScript",
//     "Python",
//     "Java",
//     "C++",
//     "C#",
//     "PHP",
//     "Ruby",
//     "Go",
//     "Rust",
//     "React",
//     "Angular",
//     "Vue",
//     "Node.js",
//     "Express",
//     "Django",
//     "Flask",
//     "MongoDB",
//     "PostgreSQL",
//     "MySQL",
//     "Redis",
//     "AWS",
//     "Azure",
//     "Docker",
//     "Kubernetes",
//     "Git",
//     "HTML",
//     "CSS",
//     "TypeScript",
//     "Sass",
//     "Bootstrap",
//   ];

//   skillKeywords.forEach((skill) => {
//     if (text.toLowerCase().includes(skill.toLowerCase())) {
//       parsed.skills.push(skill);
//     }
//   });

//   // Extract experience (look for years of experience)
//   const expRegex = /(\d+)\+?\s*(years?|yrs?)\s*(of\s*)?(experience|exp)/i;
//   const expMatch = text.match(expRegex);
//   if (expMatch) {
//     parsed.experience = `${expMatch[1]} years`;
//   }

//   // Extract summary (first paragraph that's not contact info)
//   const paragraphs = text.split("\n\n");
//   for (const paragraph of paragraphs) {
//     const trimmed = paragraph.trim();
//     if (
//       trimmed.length > 100 &&
//       !trimmed.includes("@") &&
//       !phoneRegex.test(trimmed) &&
//       trimmed.split(" ").length > 15
//     ) {
//       parsed.summary = trimmed.substring(0, 500);
//       break;
//     }
//   }

//   return parsed;
// }

// Get resume versions for a candidate
router.get("/versions/:candidateId", async (req, res) => {
  try {
    const { candidateId } = req.params;

    if (!candidateId.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).json({
        success: false,
        message: "Invalid candidate ID format",
      });
    }

    const candidate = await Candidate.findById(candidateId).select(
      "name email resumeVersions currentVersion"
    );

    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "Candidate not found",
      });
    }

    res.json({
      success: true,
      data: {
        candidateId: candidate._id,
        candidateName: candidate.name,
        candidateEmail: candidate.email,
        currentVersion: candidate.currentVersion,
        versions: candidate.resumeVersions.map((version) => ({
          version: version.version,
          filename: version.filename,
          originalname: version.originalname,
          uploadDate: version.uploadDate,
          isActive: version.isActive,
        })),
      },
    });
  } catch (error) {
    console.error("Error fetching resume versions:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching resume versions",
      error: error.message,
    });
  }
});

// Switch active resume version
router.patch("/versions/:candidateId/activate/:version", async (req, res) => {
  try {
    const { candidateId, version } = req.params;

    if (!candidateId.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).json({
        success: false,
        message: "Invalid candidate ID format",
      });
    }

    const candidate = await Candidate.findById(candidateId);
    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "Candidate not found",
      });
    }

    const targetVersion = candidate.resumeVersions.find(
      (v) => v.version === parseInt(version)
    );

    if (!targetVersion) {
      return res.status(404).json({
        success: false,
        message: "Resume version not found",
      });
    }

    // Deactivate all versions
    candidate.resumeVersions.forEach((v) => {
      v.isActive = false;
    });

    // Activate target version
    targetVersion.isActive = true;
    candidate.currentVersion = targetVersion.version;

    // Update main resume field
    candidate.resume = targetVersion.filename;
    candidate.resumeParsedData = targetVersion.parsedData;

    // Add timeline event
    candidate.timeline.push({
      event: `Switched to resume version ${targetVersion.version}: ${targetVersion.originalname}`,
      type: "info",
      date: new Date(),
    });

    await candidate.save();

    res.json({
      success: true,
      message: `Activated resume version ${targetVersion.version}`,
      data: {
        candidateId: candidate._id,
        activeVersion: candidate.currentVersion,
        filename: targetVersion.originalname,
      },
    });
  } catch (error) {
    console.error("Error activating resume version:", error);
    res.status(500).json({
      success: false,
      message: "Error activating resume version",
      error: error.message,
    });
  }
});

// Generate insights for candidate
router.post("/insights/:candidateId", async (req, res) => {
  try {
    const { candidateId } = req.params;

    // Validate ObjectId format
    if (
      !candidateId ||
      candidateId === "undefined" ||
      !candidateId.match(/^[0-9a-fA-F]{24}$/)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid candidate ID format",
      });
    }

    const candidate = await Candidate.findById(candidateId);

    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "Candidate not found",
      });
    }

    const insights = await geminiService.generateInsights(
      candidate.toObject(),
      req.body.jobDescription || ""
    );

    if (!insights.success) {
      return res.status(500).json({
        success: false,
        message: "Failed to generate insights",
        error: insights.error,
      });
    }

    res.json({
      success: true,
      message: "Insights generated successfully",
      data: insights.data,
    });
  } catch (error) {
    console.error("Error generating insights:", error);
    res.status(500).json({
      success: false,
      message: "Error generating insights",
      error: error.message,
    });
  }
});

module.exports = router;
