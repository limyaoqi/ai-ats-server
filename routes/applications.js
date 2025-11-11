const express = require("express");
const { body, validationResult } = require("express-validator");
const Application = require("../models/Application");
const Candidate = require("../models/Candidate");
const Job = require("../models/Job");

const router = express.Router();

// Helper functions
const isValidObjectId = (id) => /^[0-9a-fA-F]{24}$/.test(id);

const validateApplicationId = (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return res
      .status(400)
      .json({ success: false, message: "Invalid application ID format" });
  }
  next();
};

const handleError = (res, error, message) => {
  console.error(message, error);
  res.status(500).json({ success: false, message, error: error.message });
};

// Get all applications with filters
router.get("/", async (req, res) => {
  try {
    const { page = 1, limit = 20, status, jobId, candidateId } = req.query;

    const filters = {};
    if (status) filters.status = status;
    if (jobId) filters.jobId = jobId;
    if (candidateId) filters.candidateId = candidateId;

    const applications = await Application.find(filters)
      .populate("jobId", "title department location")
      .populate("candidateId", "name email phone position skills")
      .sort({ createdAt: -1 })
      .limit(Number(limit))
      .skip((page - 1) * limit)
      .exec();

    const total = await Application.countDocuments(filters);

    res.json({
      success: true,
      data: applications,
      pagination: {
        current: Number(page),
        pages: Math.ceil(total / limit),
        total,
        limit: Number(limit),
      },
    });
  } catch (error) {
    handleError(res, error, "Error fetching applications");
  }
});

// Get application by ID
router.get("/:id", validateApplicationId, async (req, res) => {
  try {
    const application = await Application.findById(req.params.id)
      .populate("jobId")
      .populate("candidateId");

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application not found",
      });
    }

    res.json({
      success: true,
      data: application,
    });
  } catch (error) {
    handleError(res, error, "Error fetching application");
  }
});

// Create application
router.post(
  "/",
  [
    body("jobId").isMongoId().withMessage("Valid job ID is required"),
    body("candidateId")
      .isMongoId()
      .withMessage("Valid candidate ID is required"),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      // Check if application already exists
      const existingApplication = await Application.findOne({
        jobId: req.body.jobId,
        candidateId: req.body.candidateId,
      });

      if (existingApplication) {
        return res.status(409).json({
          success: false,
          message: "Application already exists for this job and candidate",
        });
      }

      // Verify job and candidate exist
      const job = await Job.findById(req.body.jobId);
      const candidate = await Candidate.findById(req.body.candidateId);

      if (!job) {
        return res.status(404).json({
          success: false,
          message: "Job not found",
        });
      }

      if (!candidate) {
        return res.status(404).json({
          success: false,
          message: "Candidate not found",
        });
      }

      const application = new Application({
        ...req.body,
        stageHistory: [
          {
            stage: "applied",
            date: new Date(),
            changedBy: req.body.changedBy || null,
            notes: "Application submitted",
          },
        ],
      });

      await application.save();

      // Update job stats
      await job.addApplication();

      res.status(201).json({
        success: true,
        message: "Application created successfully",
        data: application,
      });
    } catch (error) {
      handleError(res, error, "Error creating application");
    }
  }
);

// Update application status
router.patch(
  "/:id/status",
  validateApplicationId,
  [
    body("status").isIn([
      "applied",
      "screening",
      "interview",
      "offer",
      "hired",
      "rejected",
    ]),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const application = await Application.findById(req.params.id);
      if (!application) {
        return res.status(404).json({
          success: false,
          message: "Application not found",
        });
      }

      const oldStatus = application.status;
      application.status = req.body.status;

      // Add to stage history
      application.stageHistory.push({
        stage: req.body.status,
        date: new Date(),
        changedBy: req.body.changedBy || null,
        notes:
          req.body.notes ||
          `Status changed from ${oldStatus} to ${req.body.status}`,
      });

      await application.save();

      // Update job stats if hired
      if (req.body.status === "hired") {
        const job = await Job.findById(application.jobId);
        if (job) {
          await job.updateHiringStats("hire");
        }
      }

      res.json({
        success: true,
        message: "Application status updated successfully",
        data: application,
      });
    } catch (error) {
      handleError(res, error, "Error updating application status");
    }
  }
);

// Add note to application
router.post(
  "/:id/notes",
  validateApplicationId,
  [
    body("content").notEmpty().withMessage("Note content is required"),
    body("author").isMongoId().withMessage("Valid author ID is required"),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const application = await Application.findById(req.params.id);
      if (!application) {
        return res.status(404).json({
          success: false,
          message: "Application not found",
        });
      }

      application.notes.push({
        author: req.body.author,
        content: req.body.content,
        date: new Date(),
      });

      await application.save();

      res.json({
        success: true,
        message: "Note added successfully",
        data: application,
      });
    } catch (error) {
      handleError(res, error, "Error adding note");
    }
  }
);

// Delete application
router.delete("/:id", validateApplicationId, async (req, res) => {
  try {
    const application = await Application.findByIdAndDelete(req.params.id);
    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application not found",
      });
    }

    res.json({
      success: true,
      message: "Application deleted successfully",
    });
  } catch (error) {
    handleError(res, error, "Error deleting application");
  }
});

module.exports = router;
