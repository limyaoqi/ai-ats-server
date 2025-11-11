const XLSX = require("xlsx");
const csv = require("csv-parser");
const fs = require("fs");
const path = require("path");

class FileParserService {
  /**
   * Parse Excel file (.xlsx, .xls)
   * @param {string} filePath - Path to the Excel file
   * @returns {Promise<Array>} - Array of parsed data objects
   */
  static async parseExcelFile(filePath) {
    try {
      const workbook = XLSX.readFile(filePath);
      const sheetName = workbook.SheetNames[0]; // Use first sheet
      const worksheet = workbook.Sheets[sheetName];

      // Convert to JSON with header row as keys
      const jsonData = XLSX.utils.sheet_to_json(worksheet, {
        header: 1, // Use first row as header
        defval: "", // Default value for empty cells
      });

      if (jsonData.length === 0) {
        throw new Error("Excel file is empty");
      }

      // First row contains headers
      const headers = jsonData[0];
      const dataRows = jsonData.slice(1);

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
      throw new Error(`Failed to parse Excel file: ${error.message}`);
    }
  }

  /**
   * Parse CSV file
   * @param {string} filePath - Path to the CSV file
   * @returns {Promise<Array>} - Array of parsed data objects
   */
  static async parseCSVFile(filePath) {
    return new Promise((resolve, reject) => {
      const results = [];
      let headers = [];
      let rowIndex = 0;

      fs.createReadStream(filePath)
        .pipe(csv())
        .on("headers", (headerList) => {
          headers = headerList.map((h) => h.trim());
        })
        .on("data", (data) => {
          // Clean up data and add row index
          const cleanData = {};
          Object.keys(data).forEach((key) => {
            const cleanKey = key.trim();
            cleanData[cleanKey] =
              typeof data[key] === "string" ? data[key].trim() : data[key];
          });
          cleanData._rowIndex = rowIndex + 2; // +2 because CSV parser starts from row 2
          results.push(cleanData);
          rowIndex++;
        })
        .on("end", () => {
          resolve({
            success: true,
            data: results,
            headers: headers,
            totalRows: results.length,
          });
        })
        .on("error", (error) => {
          reject(new Error(`Failed to parse CSV file: ${error.message}`));
        });
    });
  }

  /**
   * Parse file based on extension
   * @param {string} filePath - Path to the file
   * @param {string} originalName - Original filename
   * @returns {Promise<Object>} - Parsed data object
   */
  static async parseFile(filePath, originalName) {
    const ext = path.extname(originalName).toLowerCase();

    switch (ext) {
      case ".xlsx":
      case ".xls":
        return await this.parseExcelFile(filePath);
      case ".csv":
        return await this.parseCSVFile(filePath);
      default:
        throw new Error(`Unsupported file type: ${ext}`);
    }
  }

  /**
   * Map parsed data to candidate schema
   * @param {Array} rawData - Raw parsed data
   * @param {Object} fieldMapping - Field mapping configuration
   * @returns {Array} - Array of mapped candidate objects
   */
  static mapToCandidateSchema(rawData, fieldMapping = null) {
    // Default field mapping (flexible column name matching)
    const defaultMapping = {
      name: [
        "name",
        "full name",
        "candidate name",
        "full_name",
        "candidate_name",
      ],
      email: ["email", "email address", "e-mail", "email_address"],
      phone: [
        "phone",
        "phone number",
        "mobile",
        "contact",
        "phone_number",
        "mobile_number",
      ],
      position: [
        "position",
        "job title",
        "title",
        "role",
        "job_title",
        "desired_position",
      ],
      location: [
        "location",
        "city",
        "address",
        "residence",
        "current_location",
      ],
      experience: [
        "experience",
        "years of experience",
        "work experience",
        "years_experience",
        "total_experience",
      ],
      skills: [
        "skills",
        "technical skills",
        "skill set",
        "competencies",
        "technologies",
      ],
      education: [
        "education",
        "degree",
        "qualification",
        "university",
        "college",
      ],
      expectedSalary: [
        "salary",
        "expected salary",
        "salary expectation",
        "expected_salary",
        "salary_expectation",
      ],
      availability: [
        "availability",
        "notice period",
        "available from",
        "start date",
        "notice_period",
      ],
      linkedinUrl: [
        "linkedin",
        "linkedin url",
        "linkedin profile",
        "linkedin_url",
        "linkedin_profile",
      ],
      summary: [
        "summary",
        "profile summary",
        "about",
        "description",
        "profile_summary",
      ],
    };

    const mapping = fieldMapping || defaultMapping;

    return rawData.map((row, index) => {
      const candidate = {
        dataSource: "bulk_upload",
        importDate: new Date(),
        source: "bulk_upload",
        _originalRow: row,
        _rowIndex: row._rowIndex || index + 1,
      };

      // Map each field
      Object.keys(mapping).forEach((candidateField) => {
        const possibleColumns = mapping[candidateField];
        const rowKeys = Object.keys(row).map((k) => k.toLowerCase());

        // Find matching column
        for (const possibleCol of possibleColumns) {
          const matchingKey = rowKeys.find(
            (key) =>
              key === possibleCol.toLowerCase() ||
              key.includes(possibleCol.toLowerCase()) ||
              possibleCol.toLowerCase().includes(key)
          );

          if (matchingKey) {
            const originalKey = Object.keys(row).find(
              (k) => k.toLowerCase() === matchingKey
            );
            let value = row[originalKey];

            // Process specific fields
            if (candidateField === "skills" && value) {
              // Split skills by common delimiters
              candidate[candidateField] = value
                .split(/[,;|]/)
                .map((s) => s.trim())
                .filter((s) => s);
            } else if (candidateField === "education" && value) {
              // Convert education string to array format
              // Format: "Degree - School" or just "Degree"
              if (typeof value === "string") {
                const parts = value.split(/[-,]/);
                const educationEntry = {
                  degree: parts[0]?.trim() || value.trim(),
                  school: parts[1]?.trim() || "",
                  year: "",
                  gpa: "",
                };
                candidate[candidateField] = [educationEntry];
              } else if (Array.isArray(value)) {
                candidate[candidateField] = value;
              }
            } else if (candidateField === "email" && value) {
              // Validate email format
              const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
              if (emailRegex.test(value.trim())) {
                candidate[candidateField] = value.trim().toLowerCase();
              }
            } else if (value && typeof value === "string") {
              candidate[candidateField] = value.trim();
            } else if (value) {
              candidate[candidateField] = value;
            }
            break;
          }
        }
      });

      // Validation and defaults
      if (!candidate.name) {
        candidate._validationErrors = candidate._validationErrors || [];
        candidate._validationErrors.push("Name is required");
      }

      if (!candidate.email) {
        candidate._validationErrors = candidate._validationErrors || [];
        candidate._validationErrors.push("Email is required");
      }

      if (!candidate.position) {
        candidate.position = "Not Specified";
      }

      return candidate;
    });
  }

  /**
   * Validate mapped candidates
   * @param {Array} candidates - Array of mapped candidate objects
   * @returns {Object} - Validation results
   */
  static validateCandidates(candidates) {
    const validCandidates = [];
    const invalidCandidates = [];
    const duplicateEmails = new Set();
    const emailsSeen = new Set();

    candidates.forEach((candidate) => {
      const errors = candidate._validationErrors || [];

      // Check for duplicate emails within the file
      if (candidate.email) {
        if (emailsSeen.has(candidate.email)) {
          duplicateEmails.add(candidate.email);
          errors.push("Duplicate email within file");
        } else {
          emailsSeen.add(candidate.email);
        }
      }

      if (errors.length > 0) {
        candidate._validationErrors = errors;
        invalidCandidates.push(candidate);
      } else {
        // Remove validation fields from valid candidates
        delete candidate._validationErrors;
        validCandidates.push(candidate);
      }
    });

    return {
      valid: validCandidates,
      invalid: invalidCandidates,
      duplicateEmails: Array.from(duplicateEmails),
      summary: {
        total: candidates.length,
        valid: validCandidates.length,
        invalid: invalidCandidates.length,
        duplicates: duplicateEmails.size,
      },
    };
  }

  /**
   * Get suggested field mapping based on headers
   * @param {Array} headers - Array of column headers
   * @returns {Object} - Suggested field mapping
   */
  static suggestFieldMapping(headers) {
    const suggestions = {};
    const defaultMapping = {
      name: [
        "name",
        "full name",
        "candidate name",
        "full_name",
        "candidate_name",
      ],
      email: ["email", "email address", "e-mail", "email_address"],
      phone: ["phone", "phone number", "mobile", "contact", "phone_number"],
      position: ["position", "job title", "title", "role", "job_title"],
      location: ["location", "city", "address", "residence"],
      experience: ["experience", "years of experience", "work experience"],
      skills: ["skills", "technical skills", "skill set", "competencies"],
    };

    Object.keys(defaultMapping).forEach((field) => {
      const possibleMatches = defaultMapping[field];
      const matchedHeader = headers.find((header) =>
        possibleMatches.some(
          (match) =>
            header.toLowerCase().includes(match.toLowerCase()) ||
            match.toLowerCase().includes(header.toLowerCase())
        )
      );

      if (matchedHeader) {
        suggestions[field] = matchedHeader;
      }
    });

    return {
      suggestions,
      unmappedHeaders: headers.filter(
        (header) => !Object.values(suggestions).includes(header)
      ),
    };
  }
}

module.exports = FileParserService;
