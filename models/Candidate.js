const mongoose = require("mongoose");

const candidateSchema = new mongoose.Schema(
  {
    // Basic Information
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    phone: {
      type: String,
      trim: true,
    },
    resume: {
      type: String,
      default: "",
    },
    location: {
      type: String,
      trim: true,
    },

    // Professional Information
    position: {
      type: String,
      required: true,
      trim: true,
    },
    skills: [
      {
        type: String,
        trim: true,
      },
    ],
    experience: {
      type: String,
      trim: true,
    },
    summary: {
      type: String,
      trim: true,
    },
    expectedSalary: {
      type: String,
      trim: true,
    },

    // Additional Professional Information
    availability: {
      type: String,
      trim: true,
    },

    // Social Links
    linkedinUrl: {
      type: String,
      trim: true,
    },
    portfolioUrl: {
      type: String,
      trim: true,
    },

    // Resume Information
    resumeParsedData: {
      type: mongoose.Schema.Types.Mixed,
    },

    // Resume Versions for handling duplicates
    resumeVersions: [
      {
        version: {
          type: Number,
          default: 1,
        },
        filename: String,
        originalname: String,
        uploadDate: {
          type: Date,
          default: Date.now,
        },
        parsedData: mongoose.Schema.Types.Mixed,
        isActive: {
          type: Boolean,
          default: false,
        },
      },
    ],

    // Current active version
    currentVersion: {
      type: Number,
      default: 1,
    },

    // Education
    education: [
      {
        degree: String,
        school: String,
        year: String,
        gpa: String,
      },
    ],

    // Work History
    workHistory: [
      {
        title: String,
        company: String,
        duration: String,
        description: String,
        startDate: Date,
        endDate: Date,
      },
    ],

    // Application Status
    status: {
      type: String,
      enum: ["active", "hired", "rejected", "archived"],
      default: "active",
    },

    // Source Information
    source: {
      type: String,
      enum: [
        "email",
        "website",
        "linkedin",
        "indeed",
        "referral",
        "pdf",
        "bulk_upload",
        "google_sheets",
        "other",
      ],
      default: "website",
    },
    sourceDetails: {
      type: String,
      trim: true,
    },

    // Data Import Information
    dataSource: {
      type: String,
      enum: ["manual", "pdf", "bulk_upload", "google_sheets"],
      default: "manual",
    },
    importBatchId: {
      type: String,
      trim: true,
    },
    importDate: {
      type: Date,
    },

    // Notes and Comments
    notes: [
      {
        author: String,
        content: String,
        date: {
          type: Date,
          default: Date.now,
        },
      },
    ],

    // Timeline/Activity
    timeline: [
      {
        event: String,
        type: {
          type: String,
          enum: ["info", "success", "warning", "error"],
          default: "info",
        },
        date: {
          type: Date,
          default: Date.now,
        },
        details: String,
      },
    ],

    // Metadata
    appliedDate: {
      type: Date,
      default: Date.now,
    },
    lastUpdated: {
      type: Date,
      default: Date.now,
    },
    updatedBy: String,
  },
  {
    timestamps: true,
  }
);

// Indexes for search optimization
candidateSchema.index({ name: "text", position: "text", skills: "text" });
candidateSchema.index({ email: 1 });
candidateSchema.index({ status: 1 });
candidateSchema.index({ appliedDate: -1 });

// Virtual for full name (if splitting first/last name later)
candidateSchema.virtual("displayName").get(function () {
  return this.name;
});

// Pre-save middleware to update lastUpdated
candidateSchema.pre("save", function (next) {
  this.lastUpdated = new Date();
  next();
});

// Method to add timeline event
candidateSchema.methods.addTimelineEvent = function (
  event,
  type = "info",
  details = ""
) {
  this.timeline.push({
    event,
    type,
    details,
    date: new Date(),
  });
  return this.save();
};

// Method to update status and add timeline event
candidateSchema.methods.updateStatus = function (newStatus, details = "") {
  const oldStatus = this.status;
  this.status = newStatus;

  // Add timeline event without saving (to avoid parallel save)
  this.timeline.push({
    event: `Status changed from ${oldStatus} to ${newStatus}`,
    type: "info",
    details: details,
    date: new Date(),
  });

  return this.save();
};

// Method to add note
candidateSchema.methods.addNote = function (author, content) {
  this.notes.push({
    author,
    content,
    date: new Date(),
  });
  return this.save();
};

// Method to add new resume version
candidateSchema.methods.addResumeVersion = function (
  filename,
  originalname,
  parsedData
) {
  // Deactivate all previous versions
  this.resumeVersions.forEach((version) => {
    version.isActive = false;
  });

  // Add new version
  const newVersion = this.resumeVersions.length + 1;
  this.resumeVersions.push({
    version: newVersion,
    filename,
    originalname,
    uploadDate: new Date(),
    parsedData,
    isActive: true,
  });

  this.currentVersion = newVersion;

  // Update main resume field to point to latest version
  this.resume = filename;

  // Add timeline event
  this.timeline.push({
    event: `New resume version ${newVersion} uploaded: ${originalname}`,
    type: "info",
    date: new Date(),
  });

  return this.save();
};

// Method to get active resume version
candidateSchema.methods.getActiveResumeVersion = function () {
  return this.resumeVersions.find((version) => version.isActive);
};

// Static method to search candidates
candidateSchema.statics.searchCandidates = function (query, filters = {}) {
  const searchQuery = {};

  // Text search
  if (query) {
    searchQuery.$text = { $search: query };
  }

  // Status filter
  if (filters.status) {
    searchQuery.status = filters.status;
  }

  // Skills filter
  if (filters.skills && filters.skills.length > 0) {
    searchQuery.skills = { $in: filters.skills };
  }

  // Experience filter
  if (filters.experience) {
    searchQuery.experience = new RegExp(filters.experience, "i");
  }

  // Location filter
  if (filters.location) {
    searchQuery.location = new RegExp(filters.location, "i");
  }

  return this.find(searchQuery).sort({ appliedDate: -1 });
};

module.exports = mongoose.model("Candidate", candidateSchema);
