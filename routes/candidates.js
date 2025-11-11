// routes/candidates.js
const express = require("express");
const { body, validationResult } = require("express-validator");
const Candidate = require("../models/Candidate");
const Job = require("../models/Job");

const router = express.Router();

// ===== Helper functions =====
const isValidObjectId = (id) => /^[0-9a-fA-F]{24}$/.test(id);

const validateCandidateId = (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return res
      .status(400)
      .json({ success: false, message: "Invalid candidate ID format" });
  }
  next();
};

const handleError = (res, error, message) => {
  console.error(message, error);
  res.status(500).json({ success: false, message, error: error.message });
};

// ===== Routes =====

// Get candidate statistics (must be before :id)
router.get("/stats/overview", async (req, res) => {
  try {
    const stats = await Candidate.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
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
    handleError(res, error, "Error fetching candidate statistics");
  }
});

// Get all candidates with filters + pagination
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

    if (status) filters.status = status;
    if (experience) filters.experience = new RegExp(experience, "i");
    if (location) filters.location = new RegExp(location, "i");
    if (skills) {
      const skillsArray = Array.isArray(skills) ? skills : skills.split(",");
      filters.skills = { $in: skillsArray };
    }

    let query = Candidate.find(filters);

    if (search)
      query = Candidate.find({ ...filters, $text: { $search: search } });

    const candidates = await query
      .sort({ appliedDate: -1 })
      .limit(Number(limit))
      .skip((page - 1) * limit)
      .exec();

    const total = await Candidate.countDocuments(filters);

    res.json({
      success: true,
      data: candidates,
      pagination: {
        current: Number(page),
        pages: Math.ceil(total / limit),
        total,
        limit: Number(limit),
      },
    });
  } catch (error) {
    handleError(res, error, "Error fetching candidates");
  }
});

// Get candidate by ID
router.get("/:id", validateCandidateId, async (req, res) => {
  try {
    const candidate = await Candidate.findById(req.params.id);

    if (!candidate)
      return res
        .status(404)
        .json({ success: false, message: "Candidate not found" });

    res.json({ success: true, data: candidate });
  } catch (error) {
    handleError(res, error, "Error fetching candidate");
  }
});

// Create candidate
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
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const existingCandidate = await Candidate.findOne({
        email: req.body.email,
      });
      if (existingCandidate) {
        return res.status(409).json({
          success: false,
          message: "Candidate with this email already exists",
        });
      }

      const candidate = new Candidate({
        ...req.body,
        timeline: [
          { event: "Application submitted", type: "info", date: new Date() },
        ],
      });

      // Removed job application logic as appliedJobs is not in the model

      await candidate.save();

      res.status(201).json({
        success: true,
        message: "Candidate created successfully",
        data: candidate,
      });
    } catch (error) {
      handleError(res, error, "Error creating candidate");
    }
  }
);

// Update candidate
router.put(
  "/:id",
  validateCandidateId,
  [
    body("email")
      .optional()
      .isEmail()
      .normalizeEmail()
      .withMessage("Valid email is required"),
    body("status").optional().isIn(["active", "hired", "rejected", "archived"]),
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
      if (!candidate)
        return res
          .status(404)
          .json({ success: false, message: "Candidate not found" });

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

      // Remove status from body to prevent conflicts with dedicated status endpoint
      const { status, statusNote, ...updateData } = req.body;

      Object.assign(candidate, updateData, {
        updatedBy: req.body.updatedBy || "system",
      });

      await candidate.save();

      res.json({
        success: true,
        message: "Candidate updated successfully",
        data: candidate,
      });
    } catch (error) {
      handleError(res, error, "Error updating candidate");
    }
  }
);

// Delete candidate
router.delete("/:id", validateCandidateId, async (req, res) => {
  try {
    const candidate = await Candidate.findByIdAndDelete(req.params.id);
    if (!candidate)
      return res
        .status(404)
        .json({ success: false, message: "Candidate not found" });

    res.json({ success: true, message: "Candidate deleted successfully" });
  } catch (error) {
    handleError(res, error, "Error deleting candidate");
  }
});

// Add note
router.post(
  "/:id/notes",
  validateCandidateId,
  [body("content").notEmpty(), body("author").notEmpty()],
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
      if (!candidate)
        return res
          .status(404)
          .json({ success: false, message: "Candidate not found" });

      await candidate.addNote(req.body.author, req.body.content);

      res.json({
        success: true,
        message: "Note added successfully",
        data: candidate,
      });
    } catch (error) {
      handleError(res, error, "Error adding note");
    }
  }
);

// Update status
router.patch(
  "/:id/status",
  validateCandidateId,
  [body("status").isIn(["active", "hired", "rejected", "archived"])],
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

      // Use findOneAndUpdate to avoid parallel save issues
      const oldCandidate = await Candidate.findById(req.params.id);
      if (!oldCandidate) {
        return res.status(404).json({
          success: false,
          message: "Candidate not found",
        });
      }

      // Check if status is actually changing
      if (oldCandidate.status === req.body.status) {
        return res.json({
          success: true,
          message: "Status is already set to this value",
          data: oldCandidate,
        });
      }

      // Update with atomic operation to prevent race conditions
      const candidate = await Candidate.findByIdAndUpdate(
        req.params.id,
        {
          $set: {
            status: req.body.status,
            lastUpdated: new Date(),
          },
          $push: {
            timeline: {
              event: `Status changed from ${oldCandidate.status} to ${req.body.status}`,
              type: "info",
              details: req.body.details || "",
              date: new Date(),
            },
          },
        },
        { new: true, runValidators: true }
      );

      res.json({
        success: true,
        message: "Status updated successfully",
        data: candidate,
      });
    } catch (error) {
      handleError(res, error, "Error updating status");
    }
  }
);

module.exports = router;
