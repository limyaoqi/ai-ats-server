const express = require("express");
const mongoose = require("mongoose");
const Job = require("../models/Job");
const Candidate = require("../models/Candidate");
const Application = require("../models/Application");
const User = require("../models/User");
const {
  authenticateToken,
  requireAdmin,
  requireManagerOrAdmin,
} = require("../middleware/auth");

const router = express.Router();

// Apply authentication to all routes
router.use(authenticateToken);

// Get dashboard overview stats
router.get("/dashboard", requireManagerOrAdmin, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    // Default to current month if no dates provided
    const start = startDate
      ? new Date(startDate)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    // Total counts
    const totalJobs = await Job.countDocuments();
    const activeJobs = await Job.countDocuments({ status: "active" });
    const totalCandidates = await Candidate.countDocuments();
    const totalApplications = await Application.countDocuments();

    // Period-specific stats
    const periodApplications = await Application.countDocuments({
      createdAt: { $gte: start, $lte: end },
    });

    const periodHires = await Application.countDocuments({
      status: "hired",
      updatedAt: { $gte: start, $lte: end },
    });

    // Hiring funnel
    const funnelStats = await Application.aggregate([
      {
        $match: {
          createdAt: { $gte: start, $lte: end },
        },
      },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
        },
      },
    ]);

    // Top performing recruiters
    const recruiterStats = await Application.aggregate([
      {
        $match: {
          createdAt: { $gte: start, $lte: end },
        },
      },
      {
        $lookup: {
          from: "jobs",
          localField: "jobId",
          foreignField: "_id",
          as: "job",
        },
      },
      {
        $unwind: "$job",
      },
      {
        $lookup: {
          from: "users",
          localField: "job.recruiter",
          foreignField: "_id",
          as: "recruiter",
        },
      },
      {
        $unwind: { path: "$recruiter", preserveNullAndEmptyArrays: true },
      },
      {
        $group: {
          _id: "$recruiter._id",
          recruiterName: {
            $first: {
              $concat: ["$recruiter.firstName", " ", "$recruiter.lastName"],
            },
          },
          totalApplications: { $sum: 1 },
          hires: {
            $sum: {
              $cond: [{ $eq: ["$status", "hired"] }, 1, 0],
            },
          },
          interviews: {
            $sum: {
              $cond: [{ $eq: ["$status", "interview"] }, 1, 0],
            },
          },
        },
      },
      {
        $sort: { totalApplications: -1 },
      },
      {
        $limit: 10,
      },
    ]);

    res.json({
      success: true,
      data: {
        overview: {
          totalJobs,
          activeJobs,
          totalCandidates,
          totalApplications,
          periodApplications,
          periodHires,
          hireRate:
            periodApplications > 0
              ? ((periodHires / periodApplications) * 100).toFixed(1)
              : 0,
        },
        funnel: funnelStats,
        topRecruiters: recruiterStats,
        period: { start, end },
      },
    });
  } catch (error) {
    console.error("Error fetching dashboard stats:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching dashboard statistics",
      error: error.message,
    });
  }
});

// Get recruiter performance report
router.get("/recruiters", requireManagerOrAdmin, async (req, res) => {
  try {
    const { startDate, endDate, recruiterId } = req.query;

    const start = startDate
      ? new Date(startDate)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    let matchStage = {
      createdAt: { $gte: start, $lte: end },
    };

    // If specific recruiter requested and user is not admin, restrict to their own data
    if (recruiterId) {
      matchStage.recruiterId = new mongoose.Types.ObjectId(recruiterId);
    } else if (req.user.role !== "admin") {
      matchStage.recruiterId = req.user._id;
    }

    const recruiterStats = await Application.aggregate([
      {
        $lookup: {
          from: "jobs",
          localField: "jobId",
          foreignField: "_id",
          as: "job",
        },
      },
      {
        $unwind: "$job",
      },
      {
        $match: {
          "job.createdAt": { $gte: start, $lte: end },
        },
      },
      {
        $lookup: {
          from: "users",
          localField: "job.recruiter",
          foreignField: "_id",
          as: "recruiter",
        },
      },
      {
        $unwind: { path: "$recruiter", preserveNullAndEmptyArrays: true },
      },
      {
        $group: {
          _id: "$recruiter._id",
          recruiterName: {
            $first: {
              $concat: ["$recruiter.firstName", " ", "$recruiter.lastName"],
            },
          },
          recruiterEmail: { $first: "$recruiter.email" },
          totalJobs: { $addToSet: "$jobId" },
          totalApplications: { $sum: 1 },
          applied: {
            $sum: { $cond: [{ $eq: ["$status", "applied"] }, 1, 0] },
          },
          screening: {
            $sum: { $cond: [{ $eq: ["$status", "screening"] }, 1, 0] },
          },
          interview: {
            $sum: { $cond: [{ $eq: ["$status", "interview"] }, 1, 0] },
          },
          offer: {
            $sum: { $cond: [{ $eq: ["$status", "offer"] }, 1, 0] },
          },
          hired: {
            $sum: { $cond: [{ $eq: ["$status", "hired"] }, 1, 0] },
          },
          rejected: {
            $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] },
          },
          avgMatchScore: { $avg: "$matchScore" },
        },
      },
      {
        $addFields: {
          totalJobs: { $size: "$totalJobs" },
          hireRate: {
            $cond: [
              { $gt: ["$totalApplications", 0] },
              {
                $multiply: [{ $divide: ["$hired", "$totalApplications"] }, 100],
              },
              0,
            ],
          },
          interviewRate: {
            $cond: [
              { $gt: ["$totalApplications", 0] },
              {
                $multiply: [
                  { $divide: ["$interview", "$totalApplications"] },
                  100,
                ],
              },
              0,
            ],
          },
        },
      },
      {
        $sort: { totalApplications: -1 },
      },
    ]);

    res.json({
      success: true,
      data: {
        recruiters: recruiterStats,
        period: { start, end },
      },
    });
  } catch (error) {
    console.error("Error fetching recruiter stats:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching recruiter statistics",
      error: error.message,
    });
  }
});

// Get hiring funnel report
router.get("/funnel", requireManagerOrAdmin, async (req, res) => {
  try {
    const { startDate, endDate, department, recruiterId } = req.query;

    const start = startDate
      ? new Date(startDate)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    let pipeline = [
      {
        $match: {
          createdAt: { $gte: start, $lte: end },
        },
      },
      {
        $lookup: {
          from: "jobs",
          localField: "jobId",
          foreignField: "_id",
          as: "job",
        },
      },
      {
        $unwind: "$job",
      },
    ];

    // Add filters
    if (department) {
      pipeline.push({
        $match: { "job.department": department },
      });
    }

    if (recruiterId) {
      pipeline.push({
        $match: { "job.recruiter": new mongoose.Types.ObjectId(recruiterId) },
      });
    }

    // Group by status
    pipeline.push(
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          avgDaysInStage: {
            $avg: {
              $divide: [
                { $subtract: [new Date(), "$createdAt"] },
                1000 * 60 * 60 * 24,
              ],
            },
          },
        },
      },
      {
        $sort: { count: -1 },
      }
    );

    const funnelData = await Application.aggregate(pipeline);

    // Calculate conversion rates
    const totalApplications = funnelData.reduce(
      (sum, stage) => sum + stage.count,
      0
    );
    const funnelWithRates = funnelData.map((stage) => ({
      ...stage,
      percentage:
        totalApplications > 0
          ? ((stage.count / totalApplications) * 100).toFixed(1)
          : 0,
      avgDaysInStage: Math.round(stage.avgDaysInStage || 0),
    }));

    res.json({
      success: true,
      data: {
        funnel: funnelWithRates,
        totalApplications,
        period: { start, end },
      },
    });
  } catch (error) {
    console.error("Error fetching funnel stats:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching funnel statistics",
      error: error.message,
    });
  }
});

// Get time-to-hire report
router.get("/time-to-hire", requireManagerOrAdmin, async (req, res) => {
  try {
    const { startDate, endDate, department } = req.query;

    const start = startDate
      ? new Date(startDate)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    let pipeline = [
      {
        $match: {
          status: "hired",
          updatedAt: { $gte: start, $lte: end },
        },
      },
      {
        $lookup: {
          from: "jobs",
          localField: "jobId",
          foreignField: "_id",
          as: "job",
        },
      },
      {
        $unwind: "$job",
      },
      {
        $lookup: {
          from: "candidates",
          localField: "candidateId",
          foreignField: "_id",
          as: "candidate",
        },
      },
      {
        $unwind: "$candidate",
      },
    ];

    if (department) {
      pipeline.push({
        $match: { "job.department": department },
      });
    }

    pipeline.push(
      {
        $addFields: {
          timeToHire: {
            $divide: [
              { $subtract: ["$updatedAt", "$createdAt"] },
              1000 * 60 * 60 * 24,
            ],
          },
        },
      },
      {
        $group: {
          _id: "$job.department",
          avgTimeToHire: { $avg: "$timeToHire" },
          minTimeToHire: { $min: "$timeToHire" },
          maxTimeToHire: { $max: "$timeToHire" },
          totalHires: { $sum: 1 },
          hires: {
            $push: {
              candidateName: "$candidate.name",
              jobTitle: "$job.title",
              timeToHire: "$timeToHire",
              hiredDate: "$updatedAt",
            },
          },
        },
      },
      {
        $sort: { avgTimeToHire: 1 },
      }
    );

    const timeToHireData = await Application.aggregate(pipeline);

    // Format the data
    const formattedData = timeToHireData.map((dept) => ({
      ...dept,
      avgTimeToHire: Math.round(dept.avgTimeToHire || 0),
      minTimeToHire: Math.round(dept.minTimeToHire || 0),
      maxTimeToHire: Math.round(dept.maxTimeToHire || 0),
      hires: dept.hires.map((hire) => ({
        ...hire,
        timeToHire: Math.round(hire.timeToHire || 0),
      })),
    }));

    res.json({
      success: true,
      data: {
        departments: formattedData,
        period: { start, end },
      },
    });
  } catch (error) {
    console.error("Error fetching time-to-hire stats:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching time-to-hire statistics",
      error: error.message,
    });
  }
});

// Get source effectiveness report
router.get("/sources", requireManagerOrAdmin, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    const start = startDate
      ? new Date(startDate)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    const sourceStats = await Candidate.aggregate([
      {
        $match: {
          appliedDate: { $gte: start, $lte: end },
        },
      },
      {
        $lookup: {
          from: "applications",
          localField: "_id",
          foreignField: "candidateId",
          as: "applications",
        },
      },
      {
        $group: {
          _id: "$source",
          totalCandidates: { $sum: 1 },
          totalApplications: { $sum: { $size: "$applications" } },
          hired: {
            $sum: {
              $size: {
                $filter: {
                  input: "$applications",
                  cond: { $eq: ["$$this.status", "hired"] },
                },
              },
            },
          },
          interviewed: {
            $sum: {
              $size: {
                $filter: {
                  input: "$applications",
                  cond: { $eq: ["$$this.status", "interview"] },
                },
              },
            },
          },
        },
      },
      {
        $addFields: {
          hireRate: {
            $cond: [
              { $gt: ["$totalApplications", 0] },
              {
                $multiply: [{ $divide: ["$hired", "$totalApplications"] }, 100],
              },
              0,
            ],
          },
          interviewRate: {
            $cond: [
              { $gt: ["$totalApplications", 0] },
              {
                $multiply: [
                  { $divide: ["$interviewed", "$totalApplications"] },
                  100,
                ],
              },
              0,
            ],
          },
        },
      },
      {
        $sort: { totalCandidates: -1 },
      },
    ]);

    res.json({
      success: true,
      data: {
        sources: sourceStats,
        period: { start, end },
      },
    });
  } catch (error) {
    console.error("Error fetching source stats:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching source statistics",
      error: error.message,
    });
  }
});

// Get user activity report - Track HR and Recruiter work
router.get("/user-activity", requireManagerOrAdmin, async (req, res) => {
  try {
    const { startDate, endDate, userId, role } = req.query;

    const start = startDate
      ? new Date(startDate)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    // Get all users with their activity
    let userFilter = { isActive: true };
    if (userId) {
      userFilter._id = new mongoose.Types.ObjectId(userId);
    }
    if (role) {
      userFilter.role = role;
    }

    const userActivity = await User.aggregate([
      { $match: userFilter },
      {
        $lookup: {
          from: "jobs",
          let: { userId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$recruiter", "$$userId"] },
                    { $gte: ["$createdAt", start] },
                    { $lte: ["$createdAt", end] },
                  ],
                },
              },
            },
          ],
          as: "jobsCreated",
        },
      },
      {
        $lookup: {
          from: "jobs",
          let: { userId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$updatedBy", "$$userId"] },
                    { $gte: ["$updatedAt", start] },
                    { $lte: ["$updatedAt", end] },
                  ],
                },
              },
            },
          ],
          as: "jobsUpdated",
        },
      },
      {
        $lookup: {
          from: "candidates",
          let: { userId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$updatedBy", "$$userId"] },
                    { $gte: ["$lastUpdated", start] },
                    { $lte: ["$lastUpdated", end] },
                  ],
                },
              },
            },
          ],
          as: "candidatesProcessed",
        },
      },
      {
        $lookup: {
          from: "applications",
          let: { userId: "$_id" },
          pipeline: [
            {
              $lookup: {
                from: "jobs",
                localField: "jobId",
                foreignField: "_id",
                as: "job",
              },
            },
            {
              $unwind: "$job",
            },
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$job.recruiter", "$$userId"] },
                    { $gte: ["$updatedAt", start] },
                    { $lte: ["$updatedAt", end] },
                  ],
                },
              },
            },
          ],
          as: "applicationsManaged",
        },
      },
      {
        $addFields: {
          totalJobsCreated: { $size: "$jobsCreated" },
          totalJobsUpdated: { $size: "$jobsUpdated" },
          totalCandidatesProcessed: { $size: "$candidatesProcessed" },
          totalApplicationsManaged: { $size: "$applicationsManaged" },
          lastLoginFormatted: {
            $dateToString: {
              format: "%Y-%m-%d %H:%M",
              date: "$lastLogin",
              timezone: "UTC",
            },
          },
          // Calculate activity score
          activityScore: {
            $add: [
              { $multiply: [{ $size: "$jobsCreated" }, 5] },
              { $multiply: [{ $size: "$jobsUpdated" }, 2] },
              { $multiply: [{ $size: "$candidatesProcessed" }, 3] },
              { $multiply: [{ $size: "$applicationsManaged" }, 1] },
            ],
          },
          // Get recent activities
          recentActivities: {
            $concatArrays: [
              {
                $map: {
                  input: { $slice: ["$jobsCreated", -3] },
                  as: "job",
                  in: {
                    type: "job_created",
                    title: "$$job.title",
                    date: "$$job.createdAt",
                    description: {
                      $concat: ["Created job: ", "$$job.title"],
                    },
                  },
                },
              },
              {
                $map: {
                  input: { $slice: ["$candidatesProcessed", -3] },
                  as: "candidate",
                  in: {
                    type: "candidate_processed",
                    title: "$$candidate.name",
                    date: "$$candidate.lastUpdated",
                    description: {
                      $concat: ["Processed candidate: ", "$$candidate.name"],
                    },
                  },
                },
              },
            ],
          },
        },
      },
      {
        $project: {
          _id: 1,
          firstName: 1,
          lastName: 1,
          email: 1,
          role: 1,
          lastLogin: 1,
          lastLoginFormatted: 1,
          isActive: 1,
          totalJobsCreated: 1,
          totalJobsUpdated: 1,
          totalCandidatesProcessed: 1,
          totalApplicationsManaged: 1,
          activityScore: 1,
          recentActivities: { $slice: ["$recentActivities", -5] },
          fullName: { $concat: ["$firstName", " ", "$lastName"] },
        },
      },
      {
        $sort: { activityScore: -1 },
      },
    ]);

    // Get summary statistics
    const totalUsers = userActivity.length;
    const activeUsers = userActivity.filter(
      (user) => user.lastLogin && new Date(user.lastLogin) >= start
    ).length;
    const totalActivityScore = userActivity.reduce(
      (sum, user) => sum + user.activityScore,
      0
    );

    res.json({
      success: true,
      data: {
        users: userActivity,
        summary: {
          totalUsers,
          activeUsers,
          inactiveUsers: totalUsers - activeUsers,
          totalActivityScore,
          avgActivityScore:
            totalUsers > 0 ? (totalActivityScore / totalUsers).toFixed(1) : 0,
        },
        period: { start, end },
      },
    });
  } catch (error) {
    console.error("Error fetching user activity:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching user activity report",
      error: error.message,
    });
  }
});

// Get detailed user performance metrics
router.get(
  "/user-performance/:userId",
  requireManagerOrAdmin,
  async (req, res) => {
    try {
      const { userId } = req.params;
      const { startDate, endDate } = req.query;

      const start = startDate
        ? new Date(startDate)
        : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
      const end = endDate ? new Date(endDate) : new Date();

      // Get user details
      const user = await User.findById(userId);
      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      // Get detailed performance metrics
      const performance = await User.aggregate([
        { $match: { _id: new mongoose.Types.ObjectId(userId) } },
        {
          $lookup: {
            from: "jobs",
            let: { userId: "$_id" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ["$recruiter", "$$userId"] },
                      { $gte: ["$createdAt", start] },
                      { $lte: ["$createdAt", end] },
                    ],
                  },
                },
              },
              {
                $lookup: {
                  from: "applications",
                  localField: "_id",
                  foreignField: "jobId",
                  as: "applications",
                },
              },
            ],
            as: "jobs",
          },
        },
        {
          $addFields: {
            totalJobs: { $size: "$jobs" },
            totalApplications: {
              $sum: {
                $map: {
                  input: "$jobs",
                  as: "job",
                  in: { $size: "$$job.applications" },
                },
              },
            },
            totalHires: {
              $sum: {
                $map: {
                  input: "$jobs",
                  as: "job",
                  in: {
                    $size: {
                      $filter: {
                        input: "$$job.applications",
                        cond: { $eq: ["$$this.status", "hired"] },
                      },
                    },
                  },
                },
              },
            },
            avgApplicationsPerJob: {
              $cond: [
                { $gt: [{ $size: "$jobs" }, 0] },
                {
                  $divide: [
                    {
                      $sum: {
                        $map: {
                          input: "$jobs",
                          as: "job",
                          in: { $size: "$$job.applications" },
                        },
                      },
                    },
                    { $size: "$jobs" },
                  ],
                },
                0,
              ],
            },
            jobsByStatus: {
              $reduce: {
                input: "$jobs",
                initialValue: {
                  active: 0,
                  draft: 0,
                  paused: 0,
                  closed: 0,
                },
                in: {
                  active: {
                    $cond: [
                      { $eq: ["$$this.status", "active"] },
                      { $add: ["$$value.active", 1] },
                      "$$value.active",
                    ],
                  },
                  draft: {
                    $cond: [
                      { $eq: ["$$this.status", "draft"] },
                      { $add: ["$$value.draft", 1] },
                      "$$value.draft",
                    ],
                  },
                  paused: {
                    $cond: [
                      { $eq: ["$$this.status", "paused"] },
                      { $add: ["$$value.paused", 1] },
                      "$$value.paused",
                    ],
                  },
                  closed: {
                    $cond: [
                      { $eq: ["$$this.status", "closed"] },
                      { $add: ["$$value.closed", 1] },
                      "$$value.closed",
                    ],
                  },
                },
              },
            },
          },
        },
      ]);

      const userPerformance = performance[0] || {};

      // Calculate hire rate
      const hireRate =
        userPerformance.totalApplications > 0
          ? (
              (userPerformance.totalHires / userPerformance.totalApplications) *
              100
            ).toFixed(1)
          : 0;

      res.json({
        success: true,
        data: {
          user: {
            _id: user._id,
            fullName: `${user.firstName} ${user.lastName}`,
            email: user.email,
            role: user.role,
            lastLogin: user.lastLogin,
          },
          performance: {
            ...userPerformance,
            hireRate: parseFloat(hireRate),
            avgApplicationsPerJob: Math.round(
              userPerformance.avgApplicationsPerJob || 0
            ),
          },
          period: { start, end },
        },
      });
    } catch (error) {
      console.error("Error fetching user performance:", error);
      res.status(500).json({
        success: false,
        message: "Error fetching user performance",
        error: error.message,
      });
    }
  }
);

// Get department performance report
router.get("/departments", requireManagerOrAdmin, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    const start = startDate
      ? new Date(startDate)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    const departmentStats = await Job.aggregate([
      {
        $match: {
          createdAt: { $gte: start, $lte: end },
        },
      },
      {
        $lookup: {
          from: "applications",
          localField: "_id",
          foreignField: "jobId",
          as: "applications",
        },
      },
      {
        $group: {
          _id: "$department",
          totalJobs: { $sum: 1 },
          activeJobs: {
            $sum: { $cond: [{ $eq: ["$status", "active"] }, 1, 0] },
          },
          totalApplications: { $sum: { $size: "$applications" } },
          totalViews: { $sum: "$stats.views" },
          hired: {
            $sum: {
              $size: {
                $filter: {
                  input: "$applications",
                  cond: { $eq: ["$$this.status", "hired"] },
                },
              },
            },
          },
          avgSalaryMin: { $avg: "$salary.min" },
          avgSalaryMax: { $avg: "$salary.max" },
        },
      },
      {
        $addFields: {
          hireRate: {
            $cond: [
              { $gt: ["$totalApplications", 0] },
              {
                $multiply: [{ $divide: ["$hired", "$totalApplications"] }, 100],
              },
              0,
            ],
          },
          applicationsPerJob: {
            $cond: [
              { $gt: ["$totalJobs", 0] },
              { $divide: ["$totalApplications", "$totalJobs"] },
              0,
            ],
          },
        },
      },
      {
        $sort: { totalJobs: -1 },
      },
    ]);

    res.json({
      success: true,
      data: {
        departments: departmentStats,
        period: { start, end },
      },
    });
  } catch (error) {
    console.error("Error fetching department stats:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching department statistics",
      error: error.message,
    });
  }
});

// Export report data (CSV format)
router.get("/export/:reportType", requireAdmin, async (req, res) => {
  try {
    const { reportType } = req.params;
    const { startDate, endDate, format = "json" } = req.query;

    const start = startDate
      ? new Date(startDate)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();

    let data = [];
    let filename = `${reportType}_report_${
      start.toISOString().split("T")[0]
    }_to_${end.toISOString().split("T")[0]}`;

    switch (reportType) {
      case "applications":
        data = await Application.aggregate([
          {
            $match: {
              createdAt: { $gte: start, $lte: end },
            },
          },
          {
            $lookup: {
              from: "jobs",
              localField: "jobId",
              foreignField: "_id",
              as: "job",
            },
          },
          {
            $lookup: {
              from: "candidates",
              localField: "candidateId",
              foreignField: "_id",
              as: "candidate",
            },
          },
          {
            $unwind: "$job",
          },
          {
            $unwind: "$candidate",
          },
          {
            $project: {
              applicationDate: "$createdAt",
              candidateName: "$candidate.name",
              candidateEmail: "$candidate.email",
              jobTitle: "$job.title",
              department: "$job.department",
              status: "$status",
              matchScore: "$matchScore",
            },
          },
        ]);
        break;

      default:
        return res.status(400).json({
          success: false,
          message: "Invalid report type",
        });
    }

    if (format === "csv") {
      // Convert to CSV
      const csv = convertToCSV(data);
      res.setHeader("Content-Type", "text/csv");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filename}.csv"`
      );
      return res.send(csv);
    }

    res.json({
      success: true,
      data,
      filename: `${filename}.json`,
    });
  } catch (error) {
    console.error("Error exporting report:", error);
    res.status(500).json({
      success: false,
      message: "Error exporting report",
      error: error.message,
    });
  }
});

// Helper function to convert JSON to CSV
function convertToCSV(data) {
  if (!data.length) return "";

  const headers = Object.keys(data[0]);
  const csvHeaders = headers.join(",");

  const csvRows = data.map((row) =>
    headers
      .map((header) => {
        const value = row[header];
        return typeof value === "string"
          ? `"${value.replace(/"/g, '""')}"`
          : value;
      })
      .join(",")
  );

  return [csvHeaders, ...csvRows].join("\n");
}

module.exports = router;
