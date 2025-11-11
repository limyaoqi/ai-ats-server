const mongoose = require("mongoose");

const jobSchema = new mongoose.Schema(
  {
    // Basic Information
    title: {
      type: String,
      required: true,
      trim: true,
    },
    department: {
      type: String,
      required: true,
      trim: true,
    },
    location: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ["full-time", "part-time", "contract", "internship"],
      default: "full-time",
    },

    // Job Details
    description: {
      type: String,
      required: true,
    },
    requirements: [
      {
        type: String,
        trim: true,
      },
    ],
    responsibilities: [
      {
        type: String,
        trim: true,
      },
    ],
    skills: [
      {
        type: String,
        trim: true,
      },
    ],

    // Compensation
    salary: {
      min: Number,
      max: Number,
      currency: {
        type: String,
        default: "USD",
      },
      displayText: String, // For custom salary display like "Competitive"
    },
    benefits: [String],

    // Job Status
    status: {
      type: String,
      enum: ["draft", "active", "paused", "closed"],
      default: "draft",
    },

    // Experience Level
    experienceLevel: {
      type: String,
      enum: ["entry", "mid", "senior", "executive"],
      required: true,
    },

    // Remote Work
    remoteWork: {
      type: String,
      enum: ["on-site", "remote", "hybrid"],
      default: "on-site",
    },

    // Application Settings
    applicationDeadline: Date,
    maxApplications: {
      type: Number,
      default: null, // null means unlimited
    },

    // Application Statistics
    stats: {
      views: {
        type: Number,
        default: 0,
      },
      applications: {
        type: Number,
        default: 0,
      },
      interviews: {
        type: Number,
        default: 0,
      },
      hires: {
        type: Number,
        default: 0,
      },
    },

    // Hiring Team
    hiringManager: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    recruiter: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    interviewers: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        role: String,
      },
    ],
    // Simplified AI Matching (Auto-triggered)
    matching: {
      status: {
        type: String,
        enum: ["pending", "running", "completed", "error"],
        default: "pending",
      },
      lastRun: Date,
      candidatesMatched: {
        type: Number,
        default: 0,
      },
      emailsSent: {
        type: Number,
        default: 0,
      },
      emailsOpened: {
        type: Number,
        default: 0,
      },
      emailsReplied: {
        type: Number,
        default: 0,
      },
      hrScreened: {
        type: Number,
        default: 0,
      },
      interviewsScheduled: {
        type: Number,
        default: 0,
      },
      errorMessage: String,
    },

    // Email Outreach Tracking
    outreach: {
      batchId: String, // For n8n integration
      template: String,
      sentAt: Date,
      totalSent: {
        type: Number,
        default: 0,
      },
      opened: {
        type: Number,
        default: 0,
      },
      replied: {
        type: Number,
        default: 0,
      },
      bounced: {
        type: Number,
        default: 0,
      },
    },

    // Dates
    postedDate: {
      type: Date,
      default: Date.now,
    },
    lastUpdated: {
      type: Date,
      default: Date.now,
    },

    // Metadata
    createdBy: String,
    updatedBy: String,
  },
  {
    timestamps: true,
  }
);

// Indexes for search and performance
jobSchema.index({ title: "text", description: "text", skills: "text" });
jobSchema.index({ status: 1 });
jobSchema.index({ department: 1 });
jobSchema.index({ location: 1 });
jobSchema.index({ postedDate: -1 });
jobSchema.index({ experienceLevel: 1 });
jobSchema.index({ type: 1 });

// Virtual for application count
jobSchema.virtual("applicationCount").get(function () {
  return this.stats.applications;
});

// Virtual for formatted salary
jobSchema.virtual("formattedSalary").get(function () {
  if (this.salary.displayText) {
    return this.salary.displayText;
  }

  if (this.salary.min && this.salary.max) {
    return `$${this.salary.min.toLocaleString()} - $${this.salary.max.toLocaleString()}`;
  }

  if (this.salary.min) {
    return `$${this.salary.min.toLocaleString()}+`;
  }

  return "Competitive";
});

// Pre-save middleware
jobSchema.pre("save", function (next) {
  this.lastUpdated = new Date();

  // Auto-generate SEO fields if not provided
  if (!this.seoTitle) {
    this.seoTitle = `${this.title} - ${this.department}`;
  }

  if (!this.seoDescription) {
    this.seoDescription = this.description.substring(0, 160) + "...";
  }

  next();
});

// Method to increment view count
jobSchema.methods.incrementViews = function () {
  this.stats.views += 1;
  return this.save();
};

// Method to add application
jobSchema.methods.addApplication = function () {
  this.stats.applications += 1;
  return this.save();
};

// Method to update hiring stats
jobSchema.methods.updateHiringStats = function (type) {
  if (type === "interview") {
    this.stats.interviews += 1;
  } else if (type === "hire") {
    this.stats.hires += 1;
  }
  return this.save();
};

// Method to start AI matching process
jobSchema.methods.startMatching = function () {
  this.matching.status = "running";
  this.matching.lastRun = new Date();
  return this.save();
};

// Method to complete AI matching
jobSchema.methods.completeMatching = function (candidatesMatched) {
  this.matching.status = "completed";
  this.matching.candidatesMatched = candidatesMatched;
  return this.save();
};

// Method to update email outreach stats
jobSchema.methods.updateOutreachStats = function (stats) {
  if (stats.sent) this.outreach.totalSent += stats.sent;
  if (stats.opened) this.outreach.opened += stats.opened;
  if (stats.replied) this.outreach.replied += stats.replied;
  if (stats.bounced) this.outreach.bounced += stats.bounced;

  // Also update matching stats
  if (stats.sent) this.matching.emailsSent += stats.sent;
  if (stats.opened) this.matching.emailsOpened += stats.opened;
  if (stats.replied) this.matching.emailsReplied += stats.replied;

  return this.save();
};

// Method to update HR screening stats
jobSchema.methods.updateHRStats = function (screened, interviewed) {
  if (screened) this.matching.hrScreened += screened;
  if (interviewed) this.matching.interviewsScheduled += interviewed;
  return this.save();
};

// Method to check if job is still accepting applications
jobSchema.methods.isAcceptingApplications = function () {
  if (this.status !== "active") return false;

  if (this.applicationDeadline && new Date() > this.applicationDeadline) {
    return false;
  }

  if (this.maxApplications && this.stats.applications >= this.maxApplications) {
    return false;
  }

  return true;
};

// Static method to search jobs
jobSchema.statics.searchJobs = function (query, filters = {}) {
  const searchQuery = {};

  // Text search
  if (query) {
    searchQuery.$text = { $search: query };
  }

  // Status filter (default to active for public searches)
  searchQuery.status = filters.status || "active";

  // Department filter
  if (filters.department) {
    searchQuery.department = filters.department;
  }

  // Location filter
  if (filters.location) {
    searchQuery.location = new RegExp(filters.location, "i");
  }

  // Experience level filter
  if (filters.experienceLevel) {
    searchQuery.experienceLevel = filters.experienceLevel;
  }

  // Job type filter
  if (filters.type) {
    searchQuery.type = filters.type;
  }

  // Remote work filter
  if (filters.remoteWork) {
    searchQuery.remoteWork = filters.remoteWork;
  }

  // Skills filter
  if (filters.skills && filters.skills.length > 0) {
    searchQuery.skills = { $in: filters.skills };
  }

  return this.find(searchQuery).sort({ postedDate: -1 });
};

// Static method to get job statistics
jobSchema.statics.getJobStatistics = function () {
  return this.aggregate([
    {
      $group: {
        _id: "$status",
        count: { $sum: 1 },
        totalApplications: { $sum: "$stats.applications" },
        totalViews: { $sum: "$stats.views" },
      },
    },
  ]);
};

module.exports = mongoose.model("Job", jobSchema);
