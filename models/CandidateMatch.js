const mongoose = require("mongoose");

const candidateMatchSchema = new mongoose.Schema(
  {
    // References
    jobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Job",
      required: true,
    },
    candidateId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Candidate",
      required: true,
    },

    // Matching Information
    matchScore: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    matchReasons: [String],

    // Batch Information
    batchId: {
      type: String,
      required: true,
    },

    // Status Tracking
    status: {
      type: String,
      enum: [
        "matched", // AI matched but email not sent
        "email_sent", // Email sent via n8n
        "email_opened", // Candidate opened email
        "email_replied", // Candidate replied to email
        "hr_screened", // HR reviewed the reply
        "call_scheduled", // HR scheduled call with candidate
        "interview_scheduled", // Interview scheduled
        "rejected", // Rejected at any stage
        "hired", // Successfully hired
      ],
      default: "matched",
    },

    // Email Tracking
    emailSentAt: Date,
    emailOpenedAt: Date,
    emailRepliedAt: Date,

    // HR Process Tracking
    hrScreenedAt: Date,
    hrScreenedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    hrNotes: String,

    callScheduledAt: Date,
    callCompletedAt: Date,
    callNotes: String,

    interviewScheduledAt: Date,
    interviewCompletedAt: Date,
    interviewNotes: String,

    // Final Decision
    finalDecision: {
      type: String,
      enum: ["pending", "offer", "reject"],
      default: "pending",
    },
    finalDecisionAt: Date,
    finalDecisionBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    finalDecisionNotes: String,

    // Metadata
    createdAt: {
      type: Date,
      default: Date.now,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes for performance
candidateMatchSchema.index({ jobId: 1, candidateId: 1 }, { unique: true });
candidateMatchSchema.index({ batchId: 1 });
candidateMatchSchema.index({ status: 1 });
candidateMatchSchema.index({ matchScore: -1 });
candidateMatchSchema.index({ createdAt: -1 });

// Virtual for match percentage
candidateMatchSchema.virtual("matchPercentage").get(function () {
  return `${this.matchScore}%`;
});

// Method to update status
candidateMatchSchema.methods.updateStatus = function (
  newStatus,
  notes = "",
  userId = null
) {
  const oldStatus = this.status;
  this.status = newStatus;
  this.updatedAt = new Date();

  // Update specific timestamp fields based on status
  switch (newStatus) {
    case "email_opened":
      if (!this.emailOpenedAt) this.emailOpenedAt = new Date();
      break;
    case "email_replied":
      if (!this.emailRepliedAt) this.emailRepliedAt = new Date();
      break;
    case "hr_screened":
      if (!this.hrScreenedAt) {
        this.hrScreenedAt = new Date();
        this.hrScreenedBy = userId;
        this.hrNotes = notes;
      }
      break;
    case "call_scheduled":
      if (!this.callScheduledAt) this.callScheduledAt = new Date();
      break;
    case "interview_scheduled":
      if (!this.interviewScheduledAt) this.interviewScheduledAt = new Date();
      break;
  }

  return this.save();
};

// Method to add HR notes
candidateMatchSchema.methods.addHRNotes = function (notes, userId) {
  this.hrNotes = notes;
  this.hrScreenedBy = userId;
  this.hrScreenedAt = new Date();
  this.updatedAt = new Date();
  return this.save();
};

// Method to schedule call
candidateMatchSchema.methods.scheduleCall = function (
  notes = "",
  userId = null
) {
  this.status = "call_scheduled";
  this.callScheduledAt = new Date();
  if (notes) this.callNotes = notes;
  this.updatedAt = new Date();
  return this.save();
};

// Method to complete call
candidateMatchSchema.methods.completeCall = function (
  notes = "",
  nextStatus = "interview_scheduled"
) {
  this.callCompletedAt = new Date();
  this.callNotes = notes;
  this.status = nextStatus;
  this.updatedAt = new Date();
  return this.save();
};

// Method to make final decision
candidateMatchSchema.methods.makeFinalDecision = function (
  decision,
  notes = "",
  userId = null
) {
  this.finalDecision = decision;
  this.finalDecisionAt = new Date();
  this.finalDecisionBy = userId;
  this.finalDecisionNotes = notes;
  this.status = decision === "offer" ? "hired" : "rejected";
  this.updatedAt = new Date();
  return this.save();
};

// Static method to get match statistics for a job
candidateMatchSchema.statics.getJobMatchStats = function (jobId) {
  return this.aggregate([
    { $match: { jobId: mongoose.Types.ObjectId(jobId) } },
    {
      $group: {
        _id: "$status",
        count: { $sum: 1 },
        avgScore: { $avg: "$matchScore" },
        maxScore: { $max: "$matchScore" },
        minScore: { $min: "$matchScore" },
      },
    },
    { $sort: { count: -1 } },
  ]);
};

// Static method to get batch statistics
candidateMatchSchema.statics.getBatchStats = function (batchId) {
  return this.aggregate([
    { $match: { batchId } },
    {
      $group: {
        _id: "$status",
        count: { $sum: 1 },
        avgScore: { $avg: "$matchScore" },
      },
    },
    { $sort: { count: -1 } },
  ]);
};

// Static method to get conversion funnel for a job
candidateMatchSchema.statics.getConversionFunnel = function (jobId) {
  return this.aggregate([
    { $match: { jobId: mongoose.Types.ObjectId(jobId) } },
    {
      $group: {
        _id: null,
        totalMatched: { $sum: 1 },
        emailsSent: {
          $sum: {
            $cond: [
              {
                $in: [
                  "$status",
                  [
                    "email_sent",
                    "email_opened",
                    "email_replied",
                    "hr_screened",
                    "call_scheduled",
                    "interview_scheduled",
                    "hired",
                  ],
                ],
              },
              1,
              0,
            ],
          },
        },
        emailsOpened: {
          $sum: {
            $cond: [
              {
                $in: [
                  "$status",
                  [
                    "email_opened",
                    "email_replied",
                    "hr_screened",
                    "call_scheduled",
                    "interview_scheduled",
                    "hired",
                  ],
                ],
              },
              1,
              0,
            ],
          },
        },
        emailsReplied: {
          $sum: {
            $cond: [
              {
                $in: [
                  "$status",
                  [
                    "email_replied",
                    "hr_screened",
                    "call_scheduled",
                    "interview_scheduled",
                    "hired",
                  ],
                ],
              },
              1,
              0,
            ],
          },
        },
        hrScreened: {
          $sum: {
            $cond: [
              {
                $in: [
                  "$status",
                  [
                    "hr_screened",
                    "call_scheduled",
                    "interview_scheduled",
                    "hired",
                  ],
                ],
              },
              1,
              0,
            ],
          },
        },
        callsScheduled: {
          $sum: {
            $cond: [
              {
                $in: [
                  "$status",
                  ["call_scheduled", "interview_scheduled", "hired"],
                ],
              },
              1,
              0,
            ],
          },
        },
        interviewsScheduled: {
          $sum: {
            $cond: [
              { $in: ["$status", ["interview_scheduled", "hired"]] },
              1,
              0,
            ],
          },
        },
        hired: {
          $sum: {
            $cond: [{ $eq: ["$status", "hired"] }, 1, 0],
          },
        },
      },
    },
  ]);
};

module.exports = mongoose.model("CandidateMatch", candidateMatchSchema);
