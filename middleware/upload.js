const multer = require("multer");
const path = require("path");
const fs = require("fs");

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, "../uploads");
const candidateUploadsDir = path.join(uploadsDir, "candidates");

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

if (!fs.existsSync(candidateUploadsDir)) {
  fs.mkdirSync(candidateUploadsDir, { recursive: true });
}

// Configure storage for candidate files
const candidateStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, candidateUploadsDir);
  },
  filename: (req, file, cb) => {
    // Generate unique filename with timestamp
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname);
    const name = path.basename(file.originalname, ext);
    cb(null, `${name}-${uniqueSuffix}${ext}`);
  },
});

// File filter for candidate uploads
const candidateFileFilter = (req, file, cb) => {
  // Allow Excel, CSV, and PDF files
  const allowedTypes = [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
    "application/vnd.ms-excel", // .xls
    "text/csv", // .csv
    "application/pdf", // .pdf
  ];

  const allowedExtensions = [".xlsx", ".xls", ".csv", ".pdf"];
  const fileExtension = path.extname(file.originalname).toLowerCase();

  if (
    allowedTypes.includes(file.mimetype) ||
    allowedExtensions.includes(fileExtension)
  ) {
    cb(null, true);
  } else {
    cb(
      new Error(
        "Invalid file type. Only Excel (.xlsx, .xls), CSV (.csv), and PDF files are allowed."
      ),
      false
    );
  }
};

// Configure multer for candidate uploads
const uploadCandidateFile = multer({
  storage: candidateStorage,
  fileFilter: candidateFileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
});

// Configure multer for bulk candidate uploads (Excel/CSV only)
const uploadBulkCandidates = multer({
  storage: candidateStorage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
      "application/vnd.ms-excel", // .xls
      "text/csv", // .csv
    ];

    const allowedExtensions = [".xlsx", ".xls", ".csv"];
    const fileExtension = path.extname(file.originalname).toLowerCase();

    if (
      allowedTypes.includes(file.mimetype) ||
      allowedExtensions.includes(fileExtension)
    ) {
      cb(null, true);
    } else {
      cb(
        new Error(
          "Invalid file type. Only Excel (.xlsx, .xls) and CSV (.csv) files are allowed for bulk upload."
        ),
        false
      );
    }
  },
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB limit for bulk uploads
  },
});

// Error handling middleware for multer
const handleUploadError = (error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({
        success: false,
        message:
          "File too large. Maximum size is 10MB for single files, 25MB for bulk uploads.",
      });
    }
    if (error.code === "LIMIT_UNEXPECTED_FILE") {
      return res.status(400).json({
        success: false,
        message: "Unexpected field name. Please check your form field names.",
      });
    }
  }

  if (error.message.includes("Invalid file type")) {
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }

  next(error);
};

module.exports = {
  uploadCandidateFile,
  uploadBulkCandidates,
  handleUploadError,
};
