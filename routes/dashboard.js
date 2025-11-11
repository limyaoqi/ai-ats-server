const express = require("express");
const Candidate = require("../models/Candidate");
const Job = require("../models/Job");

const router = express.Router();

// Get dashboard statistics
router.get("/stats", async (req, res) => {
  try {
    // Get basic counts
    const totalCandidates = await Candidate.countDocuments();
    const activeJobs = await Job.countDocuments({ status: "active" });

    // Get this month's data
    const thisMonth = new Date();
    thisMonth.setDate(1);
    thisMonth.setHours(0, 0, 0, 0);

    const thisMonthCandidates = await Candidate.countDocuments({
      appliedDate: { $gte: thisMonth },
    });

    const pendingInterviews = await Candidate.countDocuments({
      status: "interview",
    });

    const thisMonthHires = await Candidate.countDocuments({
      status: "hired",
      lastUpdated: { $gte: thisMonth },
    });

    res.json({
      success: true,
      data: {
        totalCandidates,
        activeJobs,
        pendingInterviews,
        thisMonthHires,
        thisMonthCandidates,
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

// Get recent candidates
router.get("/recent-candidates", async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 5;

    const recentCandidates = await Candidate.find()
      .sort({ appliedDate: -1 })
      .limit(limit)
      .select("name position appliedDate status")
      .exec();

    const formattedCandidates = recentCandidates.map((candidate) => ({
      name: candidate.name,
      position: candidate.position,
      appliedDate: getRelativeTime(candidate.appliedDate),
      status: candidate.status,
    }));

    res.json({
      success: true,
      data: formattedCandidates,
    });
  } catch (error) {
    console.error("Error fetching recent candidates:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching recent candidates",
      error: error.message,
    });
  }
});

// Get application trends
router.get("/application-trends", async (req, res) => {
  try {
    const { period = "30days" } = req.query;

    let startDate = new Date();
    let groupBy = "$dayOfYear";

    switch (period) {
      case "7days":
        startDate.setDate(startDate.getDate() - 7);
        groupBy = "$dayOfYear";
        break;
      case "30days":
        startDate.setDate(startDate.getDate() - 30);
        groupBy = "$dayOfYear";
        break;
      case "90days":
        startDate.setDate(startDate.getDate() - 90);
        groupBy = "$week";
        break;
      case "1year":
        startDate.setFullYear(startDate.getFullYear() - 1);
        groupBy = "$month";
        break;
      default:
        startDate.setDate(startDate.getDate() - 30);
    }

    const trends = await Candidate.aggregate([
      {
        $match: {
          appliedDate: { $gte: startDate },
        },
      },
      {
        $group: {
          _id: {
            period: { [groupBy]: "$appliedDate" },
            year: { $year: "$appliedDate" },
          },
          count: { $sum: 1 },
        },
      },
      {
        $sort: { "_id.year": 1, "_id.period": 1 },
      },
    ]);

    res.json({
      success: true,
      data: trends,
    });
  } catch (error) {
    console.error("Error fetching application trends:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching application trends",
      error: error.message,
    });
  }
});

// Get hiring funnel data
router.get("/hiring-funnel", async (req, res) => {
  try {
    const funnelData = await Candidate.aggregate([
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
        },
      },
    ]);

    // Define the funnel stages in order
    const stages = [
      "new",
      "screening",
      "interview",
      "offer",
      "hired",
      "rejected",
    ];
    const funnel = stages.map((stage) => {
      const data = funnelData.find((item) => item._id === stage);
      return {
        stage: stage.charAt(0).toUpperCase() + stage.slice(1),
        count: data ? data.count : 0,
      };
    });

    // Calculate percentages based on total applications
    const totalApplications = funnel.reduce(
      (sum, stage) => sum + stage.count,
      0
    );
    const funnelWithPercentages = funnel.map((stage) => ({
      ...stage,
      percentage:
        totalApplications > 0
          ? ((stage.count / totalApplications) * 100).toFixed(1)
          : 0,
    }));

    res.json({
      success: true,
      data: funnelWithPercentages,
    });
  } catch (error) {
    console.error("Error fetching hiring funnel:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching hiring funnel data",
      error: error.message,
    });
  }
});

// Get top candidate sources
router.get("/candidate-sources", async (req, res) => {
  try {
    const sources = await Candidate.aggregate([
      {
        $group: {
          _id: "$source",
          count: { $sum: 1 },
        },
      },
      {
        $sort: { count: -1 },
      },
    ]);

    const totalCandidates = sources.reduce(
      (sum, source) => sum + source.count,
      0
    );

    const sourcesWithPercentages = sources.map((source) => ({
      source: source._id
        ? source._id.charAt(0).toUpperCase() + source._id.slice(1)
        : "Unknown",
      candidates: source.count,
      percentage:
        totalCandidates > 0
          ? ((source.count / totalCandidates) * 100).toFixed(1)
          : 0,
    }));

    res.json({
      success: true,
      data: sourcesWithPercentages,
    });
  } catch (error) {
    console.error("Error fetching candidate sources:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching candidate sources",
      error: error.message,
    });
  }
});

// Get job performance metrics
router.get("/job-performance", async (req, res) => {
  try {
    const jobPerformance = await Job.aggregate([
      {
        $match: { status: { $ne: "draft" } },
      },
      {
        $project: {
          title: 1,
          department: 1,
          views: "$stats.views",
          applications: "$stats.applications",
          conversionRate: {
            $cond: {
              if: { $gt: ["$stats.views", 0] },
              then: {
                $multiply: [
                  { $divide: ["$stats.applications", "$stats.views"] },
                  100,
                ],
              },
              else: 0,
            },
          },
        },
      },
      {
        $sort: { applications: -1 },
      },
      {
        $limit: 10,
      },
    ]);

    res.json({
      success: true,
      data: jobPerformance,
    });
  } catch (error) {
    console.error("Error fetching job performance:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching job performance data",
      error: error.message,
    });
  }
});

// Get upcoming interviews/tasks
router.get("/upcoming-tasks", async (req, res) => {
  try {
    const today = new Date();
    const nextWeek = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);

    // This would need a more sophisticated task/calendar system
    // For now, return mock data or candidates in interview stage
    const interviewCandidates = await Candidate.find({
      status: "interview",
    })
      .select("name position appliedDate")
      .sort({ appliedDate: 1 })
      .limit(5);

    const tasks = interviewCandidates.map((candidate) => ({
      type: "interview",
      candidate: candidate.name,
      position: candidate.position,
      date: "Pending scheduling",
      description: `Interview scheduled for ${candidate.name}`,
    }));

    res.json({
      success: true,
      data: tasks,
    });
  } catch (error) {
    console.error("Error fetching upcoming tasks:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching upcoming tasks",
      error: error.message,
    });
  }
});

// Get department statistics
router.get("/department-stats", async (req, res) => {
  try {
    const departmentStats = await Job.aggregate([
      {
        $group: {
          _id: "$department",
          activeJobs: {
            $sum: { $cond: [{ $eq: ["$status", "active"] }, 1, 0] },
          },
          totalApplications: { $sum: "$stats.applications" },
          totalViews: { $sum: "$stats.views" },
        },
      },
      {
        $sort: { activeJobs: -1 },
      },
    ]);

    res.json({
      success: true,
      data: departmentStats,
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

// Helper function to get relative time
function getRelativeTime(date) {
  const now = new Date();
  const diffTime = Math.abs(now - date);
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays === 1) return "1 day ago";
  if (diffDays < 7) return `${diffDays} days ago`;
  if (diffDays < 14) return "1 week ago";
  if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`;
  if (diffDays < 60) return "1 month ago";
  return `${Math.floor(diffDays / 30)} months ago`;
}

module.exports = router;
