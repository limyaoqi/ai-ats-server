const express = require("express");
const { body, validationResult } = require("express-validator");
const Job = require("../models/Job");
const Candidate = require("../models/Candidate");

const router = express.Router();

// Get all jobs with filtering and pagination
router.get("/", async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      status,
      department,
      location,
      experienceLevel,
      type,
      remoteWork,
      search,
    } = req.query;

    const filters = {};

    // Build filters
    if (status) filters.status = status;
    if (department) filters.department = department;
    if (experienceLevel) filters.experienceLevel = experienceLevel;
    if (type) filters.type = type;
    if (remoteWork) filters.remoteWork = remoteWork;
    if (location) filters.location = new RegExp(location, "i");

    let query = Job.find(filters);

    // Text search
    if (search) {
      query = Job.find({
        ...filters,
        $text: { $search: search },
      });
    }

    // Pagination
    const jobs = await query
      .sort({ postedDate: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .exec();

    const total = await Job.countDocuments(filters);

    res.json({
      success: true,
      data: jobs,
      pagination: {
        current: parseInt(page),
        pages: Math.ceil(total / limit),
        total,
        limit: parseInt(limit),
      },
    });
  } catch (error) {
    console.error("Error fetching jobs:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching jobs",
      error: error.message,
    });
  }
});

// Get job by ID
router.get("/:id", async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);

    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    // Increment view count
    await job.incrementViews();

    res.json({
      success: true,
      data: job,
    });
  } catch (error) {
    console.error("Error fetching job:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching job",
      error: error.message,
    });
  }
});

// Create new job
router.post(
  "/",
  [
    body("title").notEmpty().trim().withMessage("Job title is required"),
    body("department").notEmpty().trim().withMessage("Department is required"),
    body("location").notEmpty().trim().withMessage("Location is required"),
    body("description")
      .notEmpty()
      .trim()
      .withMessage("Job description is required"),
    body("experienceLevel")
      .isIn(["entry", "mid", "senior", "executive"])
      .withMessage("Valid experience level is required"),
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

      // Clean up the data - remove invalid ObjectId fields
      const { hiringManager, recruiter, interviewers, ...cleanData } = req.body;

      const jobData = {
        ...cleanData,
        createdBy: req.body.createdBy || "system",
        postedDate: req.body.status === "active" ? new Date() : null,
      };

      // Only add ObjectId fields if they are valid ObjectIds
      if (
        hiringManager &&
        typeof hiringManager === "string" &&
        hiringManager.match(/^[0-9a-fA-F]{24}$/)
      ) {
        jobData.hiringManager = hiringManager;
      }

      if (
        recruiter &&
        typeof recruiter === "string" &&
        recruiter.match(/^[0-9a-fA-F]{24}$/)
      ) {
        jobData.recruiter = recruiter;
      }

      if (interviewers && Array.isArray(interviewers)) {
        jobData.interviewers = interviewers.filter(
          (interviewer) =>
            interviewer.user &&
            typeof interviewer.user === "string" &&
            interviewer.user.match(/^[0-9a-fA-F]{24}$/)
        );
      }

      const job = new Job(jobData);
      await job.save();

      // Respond immediately with success
      res.status(201).json({
        success: true,
        message: "Job created successfully",
        data: job,
      });

      // Trigger AI matching immediately for active jobs (simplified workflow)
      if (job.status === "active") {
        try {
          // Import the matching service
          const MatchingService = require("../services/matchingService");

          // Start matching process in background
          setImmediate(async () => {
            try {
              await MatchingService.processJobMatching(job._id.toString());
              console.log(`Completed AI matching for job: ${job._id}`);
            } catch (matchingError) {
              console.error(
                `Error in AI matching for job ${job._id}:`,
                matchingError
              );
            }
          });

          console.log(`Started AI matching for job: ${job._id}`);
        } catch (matchingError) {
          console.error(
            `Error starting AI matching for job ${job._id}:`,
            matchingError
          );
          // Don't fail the job creation if matching fails
        }
      }
    } catch (error) {
      console.error("Error creating job:", error);
      res.status(500).json({
        success: false,
        message: "Error creating job",
        error: error.message,
      });
    }
  }
);

// Update job
router.put("/:id", async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    // Track status changes
    const wasActive = job.status === "active";
    const willBeActive = req.body.status === "active";

    // Clean and update job fields
    const { hiringManager, recruiter, interviewers, ...cleanData } = req.body;

    // Update basic fields
    Object.keys(cleanData).forEach((key) => {
      job[key] = cleanData[key];
    });

    // Handle ObjectId fields safely
    if (hiringManager !== undefined) {
      if (
        typeof hiringManager === "string" &&
        hiringManager.match(/^[0-9a-fA-F]{24}$/)
      ) {
        job.hiringManager = hiringManager;
      } else {
        job.hiringManager = undefined;
      }
    }

    if (recruiter !== undefined) {
      if (
        typeof recruiter === "string" &&
        recruiter.match(/^[0-9a-fA-F]{24}$/)
      ) {
        job.recruiter = recruiter;
      } else {
        job.recruiter = undefined;
      }
    }

    if (interviewers !== undefined) {
      if (Array.isArray(interviewers)) {
        job.interviewers = interviewers.filter(
          (interviewer) =>
            interviewer.user &&
            typeof interviewer.user === "string" &&
            interviewer.user.match(/^[0-9a-fA-F]{24}$/)
        );
      } else {
        job.interviewers = [];
      }
    }

    // Set posted date when job becomes active
    if (!wasActive && willBeActive) {
      job.postedDate = new Date();
    }

    job.updatedBy = req.body.updatedBy || "system";
    await job.save();

    res.json({
      success: true,
      message: "Job updated successfully",
      data: job,
    });
  } catch (error) {
    console.error("Error updating job:", error);
    res.status(500).json({
      success: false,
      message: "Error updating job",
      error: error.message,
    });
  }
});

// Delete job
router.delete("/:id", async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    // Check if job has applications
    const applicationsCount = await Candidate.countDocuments({
      "appliedJobs.jobId": req.params.id,
    });

    if (applicationsCount > 0 && !req.query.force) {
      return res.status(409).json({
        success: false,
        message: `Cannot delete job with ${applicationsCount} applications. Use force=true to override.`,
        applicationsCount,
      });
    }

    await Job.findByIdAndDelete(req.params.id);

    res.json({
      success: true,
      message: "Job deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting job:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting job",
      error: error.message,
    });
  }
});

// Get job candidates
router.get("/:id/candidates", async (req, res) => {
  try {
    const { page = 1, limit = 20, status } = req.query;

    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    // Build query for applications
    const applicationQuery = { jobId: req.params.id };
    if (status) {
      applicationQuery.status = status;
    }

    // Get applications with populated candidate data
    const applications = await require("../models/Application")
      .find(applicationQuery)
      .populate("candidateId")
      .sort({ createdAt: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .exec();

    // Transform data to include application info with candidate
    const candidates = applications.map((app) => ({
      ...app.candidateId.toObject(),
      applicationId: app._id,
      applicationStatus: app.status,
      appliedDate: app.createdAt,
      matchScore: app.matchScore,
      stageHistory: app.stageHistory,
    }));

    const total = await require("../models/Application").countDocuments(
      applicationQuery
    );

    res.json({
      success: true,
      data: {
        job,
        candidates,
        pagination: {
          current: parseInt(page),
          pages: Math.ceil(total / limit),
          total,
          limit: parseInt(limit),
        },
      },
    });
  } catch (error) {
    console.error("Error fetching job candidates:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching job candidates",
      error: error.message,
    });
  }
});

// Update job status
router.patch(
  "/:id/status",
  [
    body("status")
      .isIn(["draft", "active", "paused", "closed"])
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

      const job = await Job.findById(req.params.id);
      if (!job) {
        return res.status(404).json({
          success: false,
          message: "Job not found",
        });
      }

      const oldStatus = job.status;
      job.status = req.body.status;

      // Set posted date when job becomes active for the first time
      if (
        oldStatus !== "active" &&
        req.body.status === "active" &&
        !job.postedDate
      ) {
        job.postedDate = new Date();
      }

      await job.save();

      res.json({
        success: true,
        message: "Job status updated successfully",
        data: job,
      });

      // Handle AI matching based on status change (simplified)
      if (oldStatus !== "active" && req.body.status === "active") {
        // Job became active - start AI matching immediately
        try {
          const MatchingService = require("../services/matchingService");

          setImmediate(async () => {
            try {
              await MatchingService.processJobMatching(job._id.toString());
              console.log(
                `Completed AI matching for activated job: ${job._id}`
              );
            } catch (matchingError) {
              console.error(
                `Error in AI matching for job ${job._id}:`,
                matchingError
              );
            }
          });

          console.log(`Started AI matching for activated job: ${job._id}`);
        } catch (matchingError) {
          console.error(
            `Error starting AI matching for job ${job._id}:`,
            matchingError
          );
        }
      }
    } catch (error) {
      console.error("Error updating job status:", error);
      res.status(500).json({
        success: false,
        message: "Error updating job status",
        error: error.message,
      });
    }
  }
);

// Get job statistics
router.get("/stats/overview", async (req, res) => {
  try {
    const stats = await Job.aggregate([
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          totalViews: { $sum: "$stats.views" },
          totalApplications: { $sum: "$stats.applications" },
        },
      },
    ]);

    const totalJobs = await Job.countDocuments();
    const activeJobs = await Job.countDocuments({ status: "active" });

    // Average time to fill (placeholder calculation)
    const avgTimeToFill = 25; // This would need more complex calculation

    res.json({
      success: true,
      data: {
        total: totalJobs,
        active: activeJobs,
        avgTimeToFill,
        byStatus: stats,
      },
    });
  } catch (error) {
    console.error("Error fetching job stats:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching job statistics",
      error: error.message,
    });
  }
});

// Get departments list
router.get("/meta/departments", async (req, res) => {
  try {
    const departments = await Job.distinct("department");

    res.json({
      success: true,
      data: departments.sort(),
    });
  } catch (error) {
    console.error("Error fetching departments:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching departments",
      error: error.message,
    });
  }
});

// Get locations list
router.get("/meta/locations", async (req, res) => {
  try {
    const locations = await Job.distinct("location");

    res.json({
      success: true,
      data: locations.sort(),
    });
  } catch (error) {
    console.error("Error fetching locations:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching locations",
      error: error.message,
    });
  }
});

// Duplicate job
router.post("/:id/duplicate", async (req, res) => {
  try {
    const originalJob = await Job.findById(req.params.id);
    if (!originalJob) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    const jobData = originalJob.toObject();
    delete jobData._id;
    delete jobData.createdAt;
    delete jobData.updatedAt;
    delete jobData.postedDate;

    // Reset stats
    jobData.stats = {
      views: 0,
      applications: 0,
      interviews: 0,
      hires: 0,
    };

    // Set as draft
    jobData.status = "draft";
    jobData.title = `${jobData.title} (Copy)`;
    jobData.createdBy = req.body.createdBy || "system";

    const newJob = new Job(jobData);
    await newJob.save();

    res.status(201).json({
      success: true,
      message: "Job duplicated successfully",
      data: newJob,
    });
  } catch (error) {
    console.error("Error duplicating job:", error);
    res.status(500).json({
      success: false,
      message: "Error duplicating job",
      error: error.message,
    });
  }
});

// Get matching status and metrics for a job
router.get("/:id/matching", async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    res.json({
      success: true,
      data: {
        jobId: req.params.id,
        jobStatus: job.status,
        matching: job.matching || {
          status: "pending",
          candidatesMatched: 0,
          emailsSent: 0,
          emailsOpened: 0,
          emailsReplied: 0,
          hrScreened: 0,
          interviewsScheduled: 0,
        },
        outreach: job.outreach || {
          totalSent: 0,
          opened: 0,
          replied: 0,
          bounced: 0,
        },
      },
    });
  } catch (error) {
    console.error("Error fetching matching status:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching matching status",
      error: error.message,
    });
  }
});

// Manually trigger AI matching for a job
router.post("/:id/matching/trigger", async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    if (job.status !== "active") {
      return res.status(400).json({
        success: false,
        message: "Job must be active to trigger matching",
      });
    }

    // Check if matching is already running
    if (job.matching && job.matching.status === "running") {
      return res.status(409).json({
        success: false,
        message: "Matching is already in progress for this job",
      });
    }

    const MatchingService = require("../services/matchingService");

    // Start matching process
    setImmediate(async () => {
      try {
        await MatchingService.processJobMatching(req.params.id);
        console.log(`Completed manual AI matching for job: ${req.params.id}`);
      } catch (matchingError) {
        console.error(
          `Error in manual AI matching for job ${req.params.id}:`,
          matchingError
        );
      }
    });

    res.json({
      success: true,
      message: "AI matching started successfully",
    });
  } catch (error) {
    console.error("Error triggering AI matching:", error);
    res.status(500).json({
      success: false,
      message: "Error triggering AI matching",
      error: error.message,
    });
  }
});

// Get active candidates available for manual addition to job
router.get("/:id/available-candidates", async (req, res) => {
  try {
    const { page = 1, limit = 20, search } = req.query;

    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    // Get candidates already applied to this job
    const existingApplications = await require("../models/Application")
      .find({ jobId: req.params.id })
      .select("candidateId");

    const appliedCandidateIds = existingApplications.map(
      (app) => app.candidateId
    );

    // Build query for active candidates not already applied
    const candidateQuery = {
      status: "active",
      _id: { $nin: appliedCandidateIds },
    };

    // Add search functionality
    if (search) {
      candidateQuery.$text = { $search: search };
    }

    const candidates = await Candidate.find(candidateQuery)
      .select("name email phone position skills location experience")
      .sort({ name: 1 })
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .exec();

    const total = await Candidate.countDocuments(candidateQuery);

    res.json({
      success: true,
      data: {
        candidates,
        pagination: {
          current: parseInt(page),
          pages: Math.ceil(total / limit),
          total,
          limit: parseInt(limit),
        },
      },
    });
  } catch (error) {
    console.error("Error fetching available candidates:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching available candidates",
      error: error.message,
    });
  }
});

// Manually add candidate to job
router.post("/:id/add-candidate", async (req, res) => {
  try {
    const { candidateId } = req.body;

    if (!candidateId) {
      return res.status(400).json({
        success: false,
        message: "Candidate ID is required",
      });
    }

    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    const candidate = await Candidate.findById(candidateId);
    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "Candidate not found",
      });
    }

    // Check if candidate is active
    if (candidate.status !== "active") {
      return res.status(400).json({
        success: false,
        message: "Only active candidates can be added to jobs",
      });
    }

    // Check if application already exists
    const existingApplication = await require("../models/Application").findOne({
      jobId: req.params.id,
      candidateId,
    });

    if (existingApplication) {
      return res.status(409).json({
        success: false,
        message: "Candidate has already applied to this job",
      });
    }

    // Create new application
    const Application = require("../models/Application");
    const application = new Application({
      jobId: req.params.id,
      candidateId,
      status: "applied",
      stageHistory: [
        {
          stage: "applied",
          date: new Date(),
          notes: "Manually added by recruiter",
          // changedBy is optional, omit for system actions
        },
      ],
    });

    await application.save();

    // Update job stats
    await Job.findByIdAndUpdate(req.params.id, {
      $inc: { "stats.applications": 1 },
    });

    // Add timeline event to candidate
    await candidate.addTimelineEvent(
      `Manually added to job: ${job.title}`,
      "info",
      "Added by recruiter"
    );

    res.status(201).json({
      success: true,
      message: "Candidate added to job successfully",
      data: application,
    });
  } catch (error) {
    console.error("Error adding candidate to job:", error);
    res.status(500).json({
      success: false,
      message: "Error adding candidate to job",
      error: error.message,
    });
  }
});

// Add demo Malaysian jobs (for testing)
router.post("/demo/add-malaysian-jobs", async (req, res) => {
  try {
    const demoJobs = [
      {
        title: "Senior Software Engineer",
        department: "Engineering",
        location: "Kuala Lumpur, Malaysia",
        type: "full-time",
        description:
          "We are seeking a talented Senior Software Engineer to join our dynamic team in Kuala Lumpur. You will be responsible for designing, developing, and maintaining high-quality software applications using modern technologies.",
        requirements: [
          "Bachelor's degree in Computer Science or related field",
          "5+ years of experience in software development",
          "Strong knowledge of JavaScript, React, and Node.js",
          "Experience with cloud platforms (AWS/Azure/GCP)",
          "Excellent problem-solving skills",
          "Good command of English and Bahasa Malaysia",
        ],
        responsibilities: [
          "Design and develop scalable web applications",
          "Collaborate with cross-functional teams",
          "Mentor junior developers",
          "Participate in code reviews",
          "Maintain high code quality standards",
        ],
        skills: ["JavaScript", "React", "Node.js", "MongoDB", "AWS", "Docker"],
        salary: {
          min: 8000,
          max: 15000,
          currency: "MYR",
        },
        benefits: [
          "Medical Insurance",
          "Annual Leave",
          "Performance Bonus",
          "Flexible Working Hours",
        ],
        status: "active",
        experienceLevel: "senior",
        remoteWork: "hybrid",
        applicationDeadline: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days from now
        createdBy: "system",
        postedDate: new Date(),
      },
      {
        title: "Digital Marketing Specialist",
        department: "Marketing",
        location: "Penang, Malaysia",
        type: "full-time",
        description:
          "Join our innovative marketing team as a Digital Marketing Specialist. You will create and execute digital marketing campaigns across various channels to drive brand awareness and customer engagement.",
        requirements: [
          "Bachelor's degree in Marketing, Communications or related field",
          "3+ years of digital marketing experience",
          "Experience with SEO, SEM, and social media marketing",
          "Proficiency in Google Analytics and marketing tools",
          "Strong creative and analytical skills",
          "Bilingual in English and Bahasa Malaysia",
        ],
        responsibilities: [
          "Develop and execute digital marketing campaigns",
          "Manage social media platforms",
          "Analyze campaign performance and optimize ROI",
          "Create engaging content for various channels",
          "Collaborate with design and content teams",
        ],
        skills: [
          "SEO",
          "Google Ads",
          "Social Media Marketing",
          "Content Marketing",
          "Analytics",
          "Copywriting",
        ],
        salary: {
          min: 5000,
          max: 8000,
          currency: "MYR",
        },
        benefits: [
          "EPF/SOCSO",
          "Medical Coverage",
          "Training Budget",
          "Career Growth",
        ],
        status: "active",
        experienceLevel: "mid",
        remoteWork: "on-site",
        applicationDeadline: new Date(Date.now() + 45 * 24 * 60 * 60 * 1000),
        createdBy: "system",
        postedDate: new Date(),
      },
      {
        title: "HR Manager",
        department: "Human Resources",
        location: "Johor Bahru, Malaysia",
        type: "full-time",
        description:
          "We are looking for an experienced HR Manager to oversee all aspects of human resources practices and processes. You will support business needs and ensure the proper implementation of company strategy and objectives.",
        requirements: [
          "Bachelor's degree in Human Resources or related field",
          "8+ years of HR experience with 3+ years in management",
          "Strong knowledge of Malaysian labor law",
          "Experience with HRIS systems",
          "Excellent interpersonal and communication skills",
          "Fluent in English, Bahasa Malaysia, and Mandarin is a plus",
        ],
        responsibilities: [
          "Develop and implement HR strategies aligned with business objectives",
          "Manage recruitment and talent acquisition",
          "Oversee employee relations and performance management",
          "Ensure compliance with labor regulations",
          "Lead HR team and drive continuous improvement",
        ],
        skills: [
          "HR Management",
          "Recruitment",
          "Employee Relations",
          "Performance Management",
          "Labor Law",
          "HRIS",
        ],
        salary: {
          min: 10000,
          max: 16000,
          currency: "MYR",
        },
        benefits: [
          "Comprehensive Insurance",
          "Annual Bonus",
          "Professional Development",
          "Car Allowance",
        ],
        status: "active",
        experienceLevel: "senior",
        remoteWork: "on-site",
        applicationDeadline: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
        createdBy: "system",
        postedDate: new Date(),
      },
      {
        title: "Data Analyst",
        department: "Data & Analytics",
        location: "Cyberjaya, Malaysia",
        type: "full-time",
        description:
          "We are seeking a detail-oriented Data Analyst to join our growing analytics team. You will analyze complex datasets, create insightful reports, and help drive data-driven decision making across the organization.",
        requirements: [
          "Bachelor's degree in Statistics, Mathematics, Computer Science or related field",
          "2+ years of data analysis experience",
          "Proficiency in SQL, Python, and data visualization tools",
          "Experience with business intelligence platforms (Power BI/Tableau)",
          "Strong analytical and problem-solving skills",
          "Good communication skills in English",
        ],
        responsibilities: [
          "Collect, process, and analyze large datasets",
          "Create dashboards and reports for stakeholders",
          "Identify trends and patterns in data",
          "Support data-driven decision making",
          "Collaborate with various departments",
        ],
        skills: [
          "SQL",
          "Python",
          "Power BI",
          "Excel",
          "Statistics",
          "Data Visualization",
        ],
        salary: {
          min: 5500,
          max: 9000,
          currency: "MYR",
        },
        benefits: [
          "Medical & Dental",
          "Learning Allowance",
          "Flexible Hours",
          "Remote Work Options",
        ],
        status: "active",
        experienceLevel: "mid",
        remoteWork: "hybrid",
        applicationDeadline: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        createdBy: "system",
        postedDate: new Date(),
      },
      {
        title: "Customer Service Executive",
        department: "Customer Support",
        location: "Petaling Jaya, Malaysia",
        type: "full-time",
        description:
          "Join our customer service team as a Customer Service Executive. You will be the first point of contact for our customers, providing excellent service and resolving inquiries promptly and professionally.",
        requirements: [
          "Diploma or Bachelor's degree in any field",
          "1-2 years of customer service experience",
          "Excellent communication and interpersonal skills",
          "Proficiency in English and Bahasa Malaysia (Mandarin is a plus)",
          "Strong problem-solving abilities",
          "Comfortable with CRM systems",
        ],
        responsibilities: [
          "Handle customer inquiries via phone, email, and chat",
          "Resolve customer complaints efficiently",
          "Maintain customer records in CRM system",
          "Provide product information and support",
          "Collaborate with other departments to improve customer experience",
        ],
        skills: [
          "Customer Service",
          "Communication",
          "CRM",
          "Problem Solving",
          "Multi-tasking",
        ],
        salary: {
          min: 3000,
          max: 5000,
          currency: "MYR",
        },
        benefits: [
          "Medical Insurance",
          "Transportation Allowance",
          "Team Building Activities",
          "Career Progression",
        ],
        status: "active",
        experienceLevel: "entry",
        remoteWork: "on-site",
        applicationDeadline: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        createdBy: "system",
        postedDate: new Date(),
      },
    ];

    // Insert all demo jobs
    const createdJobs = await Job.insertMany(demoJobs);

    res.status(201).json({
      success: true,
      message: `Successfully created ${createdJobs.length} demo Malaysian jobs`,
      data: createdJobs,
    });
  } catch (error) {
    console.error("Error creating demo jobs:", error);
    res.status(500).json({
      success: false,
      message: "Error creating demo jobs",
      error: error.message,
    });
  }
});

module.exports = router;
