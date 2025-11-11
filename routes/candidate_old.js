const express = require("express");
const { body, validationResult } = require("express-validator");
const Candidate = require("../models/Candidate");
const Job = require("../models/Job");

const router = express.Router();

// Helper function to validate ObjectId
const isValidObjectId = (id) => {
  return id && id !== "undefined" && id.match(/^[0-9a-fA-F]{24}$/);
};

// Middleware to validate candidate ID parameter
const validateCandidateId = (req, res, next) => {
  const { id } = req.params;
  if (!isValidObjectId(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid candidate ID format",
    });
  }
  next();
};

// Get all candidates with filtering and pagination
router.get("/", async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      status,
      skills,
      experience,
      location,
      search,
    } = req.query;

    const filters = {};

    // Build filters
    if (status) filters.status = status;
    if (experience) filters.experience = experience;
    if (location) filters.location = new RegExp(location, "i");
    if (skills) {
      const skillsArray = Array.isArray(skills) ? skills : skills.split(",");
      filters.skills = { $in: skillsArray };
    }

    let query = Candidate.find(filters);

    // Text search
    if (search) {
      query = Candidate.find({
        ...filters,
        $text: { $search: search },
      });
    }

    // Pagination
    const candidates = await query
      .sort({ appliedDate: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .populate("appliedJobs.jobId", "title department")
      .exec();

    const total = await Candidate.countDocuments(filters);

    res.json({
      success: true,
      data: candidates,
      pagination: {
        current: parseInt(page),
        pages: Math.ceil(total / limit),
        total,
        limit: parseInt(limit),
      },
    });
  } catch (error) {
    console.error("Error fetching candidates:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching candidates",
      error: error.message,
    });
  }
});

// Get candidate by ID
router.get("/:id", validateCandidateId, async (req, res) => {
  try {
    const { id } = req.params;

    const candidate = await Candidate.findById(id).populate(
      "appliedJobs.jobId",
      "title department location"
    );

    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "Candidate not found",
      });
    }

    res.json({
      success: true,
      data: candidate,
    });
  } catch (error) {
    console.error("Error fetching candidate:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching candidate",
      error: error.message,
    });
  }
});

// Create new candidate
router.post(
  "/",
  [
    body("name").notEmpty().trim().withMessage("Name is required"),
    body("email")
      .isEmail()
      .normalizeEmail()
      .withMessage("Valid email is required"),
    body("position").notEmpty().trim().withMessage("Position is required"),
  ],
  async (req, res) => {
    try {
      // Check validation errors
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      // Check if candidate with email already exists
      const existingCandidate = await Candidate.findOne({
        email: req.body.email,
      });
      if (existingCandidate) {
        return res.status(409).json({
          success: false,
          message: "Candidate with this email already exists",
        });
      }

      const candidateData = {
        ...req.body,
        timeline: [
          {
            event: "Application submitted",
            type: "info",
            date: new Date(),
          },
        ],
      };

      const candidate = new Candidate(candidateData);
      await candidate.save();

      // If applying to a specific job, update job stats
      if (req.body.jobId) {
        const job = await Job.findById(req.body.jobId);
        if (job) {
          job.addApplication();
          candidate.appliedJobs.push({
            jobId: req.body.jobId,
            appliedDate: new Date(),
            status: "applied",
          });
          await candidate.save();
        }
      }

      res.status(201).json({
        success: true,
        message: "Candidate created successfully",
        data: candidate,
      });
    } catch (error) {
      console.error("Error creating candidate:", error);
      res.status(500).json({
        success: false,
        message: "Error creating candidate",
        error: error.message,
      });
    }
  }
);

// Update candidate
router.put(
  "/:id",
  validateCandidateId,
  [
    body("name")
      .optional()
      .custom((value) => {
        if (value !== undefined && value.trim() === "") {
          throw new Error("Name cannot be empty");
        }
        return true;
      }),
    body("email")
      .optional()
      .isEmail()
      .normalizeEmail()
      .withMessage("Valid email is required"),
    body("position")
      .optional()
      .custom((value) => {
        if (value !== undefined && value.trim() === "") {
          throw new Error("Position cannot be empty");
        }
        return true;
      }),
    body("status")
      .optional()
      .isIn(["new", "screening", "interview", "offer", "hired", "rejected"])
      .withMessage("Invalid status"),
  ],
  async (req, res) => {
    try {
      // Check validation errors
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const candidate = await Candidate.findById(req.params.id);
      if (!candidate) {
        return res.status(404).json({
          success: false,
          message: "Candidate not found",
        });
      }

      // Check for email conflicts if email is being updated
      if (req.body.email && req.body.email !== candidate.email) {
        const existingCandidate = await Candidate.findOne({
          email: req.body.email,
          _id: { $ne: req.params.id },
        });
        if (existingCandidate) {
          return res.status(409).json({
            success: false,
            message: "Another candidate with this email already exists",
          });
        }
      }

      // Track status changes
      if (req.body.status && req.body.status !== candidate.status) {
        const oldStatus = candidate.status;
        candidate.status = req.body.status;
        candidate.timeline.push({
          event: `Status changed from ${oldStatus} to ${req.body.status}`,
          type: "info",
          date: new Date(),
          details: req.body.statusNote || "",
        });
      }

      // Update other fields
      Object.keys(req.body).forEach((key) => {
        if (key !== "status") {
          candidate[key] = req.body[key];
        }
      });

      candidate.updatedBy = req.body.updatedBy || "system";
      await candidate.save();

      res.json({
        success: true,
        message: "Candidate updated successfully",
        data: candidate,
      });
    } catch (error) {
      console.error("Error updating candidate:", error);
      res.status(500).json({
        success: false,
        message: "Error updating candidate",
        error: error.message,
      });
    }
  }
);

// Delete candidate
router.delete("/:id", validateCandidateId, async (req, res) => {
  try {
    const candidate = await Candidate.findById(req.params.id);
    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "Candidate not found",
      });
    }

    await Candidate.findByIdAndDelete(req.params.id);

    res.json({
      success: true,
      message: "Candidate deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting candidate:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting candidate",
      error: error.message,
    });
  }
});

// Add note to candidate
router.post(
  "/:id/notes",
  validateCandidateId,
  [
    body("content").notEmpty().trim().withMessage("Note content is required"),
    body("author").notEmpty().trim().withMessage("Author is required"),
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

      const candidate = await Candidate.findById(req.params.id);
      if (!candidate) {
        return res.status(404).json({
          success: false,
          message: "Candidate not found",
        });
      }

      await candidate.addNote(req.body.author, req.body.content);

      res.json({
        success: true,
        message: "Note added successfully",
        data: candidate,
      });
    } catch (error) {
      console.error("Error adding note:", error);
      res.status(500).json({
        success: false,
        message: "Error adding note",
        error: error.message,
      });
    }
  }
);

// Update candidate status
router.patch(
  "/:id/status",
  validateCandidateId,
  [
    body("status")
      .isIn(["new", "screening", "interview", "offer", "hired", "rejected"])
      .withMessage("Invalid status"),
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

      const candidate = await Candidate.findById(req.params.id);
      if (!candidate) {
        return res.status(404).json({
          success: false,
          message: "Candidate not found",
        });
      }

      await candidate.updateStatus(req.body.status, req.body.details || "");

      res.json({
        success: true,
        message: "Status updated successfully",
        data: candidate,
      });
    } catch (error) {
      console.error("Error updating status:", error);
      res.status(500).json({
        success: false,
        message: "Error updating status",
        error: error.message,
      });
    }
  }
);

// Get candidate statistics
router.get("/stats/overview", async (req, res) => {
  try {
    const stats = await Candidate.aggregate([
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
        },
      },
    ]);

    const totalCandidates = await Candidate.countDocuments();
    const thisMonth = new Date();
    thisMonth.setDate(1);
    const thisMonthCandidates = await Candidate.countDocuments({
      appliedDate: { $gte: thisMonth },
    });

    res.json({
      success: true,
      data: {
        total: totalCandidates,
        thisMonth: thisMonthCandidates,
        byStatus: stats,
      },
    });
  } catch (error) {
    console.error("Error fetching candidate stats:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching candidate statistics",
      error: error.message,
    });
  }
});

module.exports = router;
