const Agenda = require("agenda");
const mongoose = require("mongoose");
const Job = require("../models/Job");
const Candidate = require("../models/Candidate");
const Application = require("../models/Application");
const aiService = require("./aiService");

class AgendaService {
  constructor() {
    this.agenda = new Agenda({
      db: { address: process.env.MONGODB_URI, collection: "agendaJobs" },
      processEvery: "30 seconds",
      maxConcurrency: 20,
      defaultConcurrency: 5,
      defaultLockLifetime: 10000,
    });

    this.setupJobs();
    this.start();
  }

  setupJobs() {
    // Job to match candidates with new job postings
    this.agenda.define("match candidates to job", async (job) => {
      const { jobId } = job.attrs.data;
      console.log(`Starting AI matching for job: ${jobId}`);

      try {
        await this.matchCandidatesToJob(jobId);
        console.log(`Completed AI matching for job: ${jobId}`);
      } catch (error) {
        console.error(`Error in AI matching for job ${jobId}:`, error);
        throw error;
      }
    });

    // Job to update candidate match scores periodically
    this.agenda.define("update candidate match scores", async (job) => {
      const { jobId } = job.attrs.data;
      console.log(`Updating match scores for job: ${jobId}`);

      try {
        await this.updateMatchScores(jobId);
        console.log(`Updated match scores for job: ${jobId}`);
      } catch (error) {
        console.error(`Error updating match scores for job ${jobId}:`, error);
        throw error;
      }
    });

    // Job to send notifications about new matches
    this.agenda.define("send match notifications", async (job) => {
      const { jobId, matches } = job.attrs.data;
      console.log(
        `Sending notifications for ${matches.length} matches for job: ${jobId}`
      );

      try {
        await this.sendMatchNotifications(jobId, matches);
        console.log(`Sent notifications for job: ${jobId}`);
      } catch (error) {
        console.error(`Error sending notifications for job ${jobId}:`, error);
        throw error;
      }
    });

    // Cleanup old agenda jobs
    this.agenda.define("cleanup old jobs", async () => {
      console.log("Cleaning up old agenda jobs...");
      try {
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - 7); // Keep jobs for 7 days

        await this.agenda.cancel({
          lastFinishedAt: { $lt: cutoffDate },
          $or: [
            { name: "match candidates to job" },
            { name: "update candidate match scores" },
            { name: "send match notifications" },
          ],
        });

        console.log("Cleaned up old agenda jobs");
      } catch (error) {
        console.error("Error cleaning up old jobs:", error);
      }
    });
  }

  async start() {
    await this.agenda.start();
    console.log("Agenda service started");

    // Schedule periodic cleanup
    await this.agenda.every("1 day", "cleanup old jobs");
  }

  async stop() {
    await this.agenda.stop();
    console.log("Agenda service stopped");
  }

  // Schedule AI matching for a new job
  async scheduleJobMatching(jobId) {
    try {
      // Schedule immediate matching
      await this.agenda.now("match candidates to job", { jobId });

      // Schedule periodic updates (every 6 hours for active jobs)
      await this.agenda.every(
        "6 hours",
        `update match scores for job ${jobId}`,
        { jobId }
      );

      console.log(`Scheduled AI matching for job: ${jobId}`);
    } catch (error) {
      console.error(`Error scheduling job matching for ${jobId}:`, error);
      throw error;
    }
  }

  // Cancel scheduled jobs for a job (when job is closed/deleted)
  async cancelJobMatching(jobId) {
    try {
      await this.agenda.cancel({
        $or: [
          { name: "match candidates to job", "data.jobId": jobId },
          { name: `update match scores for job ${jobId}` },
          { name: "update candidate match scores", "data.jobId": jobId },
        ],
      });

      console.log(`Cancelled AI matching for job: ${jobId}`);
    } catch (error) {
      console.error(`Error cancelling job matching for ${jobId}:`, error);
    }
  }

  // Core AI matching logic
  async matchCandidatesToJob(jobId) {
    try {
      const job = await Job.findById(jobId);
      if (!job || job.status !== "active") {
        console.log(`Job ${jobId} is not active, skipping matching`);
        return;
      }

      // Get all candidates who haven't applied to this job
      const existingApplications = await Application.find({ jobId }).select(
        "candidateId"
      );
      const appliedCandidateIds = existingApplications.map((app) =>
        app.candidateId.toString()
      );

      const candidates = await Candidate.find({
        _id: { $nin: appliedCandidateIds },
        status: "active",
      }).limit(100); // Process in batches

      if (candidates.length === 0) {
        console.log(`No new candidates to match for job ${jobId}`);
        return;
      }

      console.log(
        `Processing ${candidates.length} candidates for job ${jobId}`
      );

      const matches = [];
      const batchSize = 10;

      // Process candidates in batches to avoid overwhelming the AI service
      for (let i = 0; i < candidates.length; i += batchSize) {
        const batch = candidates.slice(i, i + batchSize);

        const batchPromises = batch.map(async (candidate) => {
          try {
            const matchScore = await aiService.calculateJobMatch(
              job,
              candidate
            );

            // Only consider candidates with a reasonable match score
            if (matchScore >= (job.aiScreening?.minimumScore || 60)) {
              return {
                candidateId: candidate._id,
                candidate: candidate,
                matchScore: matchScore,
                matchReasons: await aiService.getMatchReasons(job, candidate),
              };
            }
            return null;
          } catch (error) {
            console.error(
              `Error calculating match for candidate ${candidate._id}:`,
              error
            );
            return null;
          }
        });

        const batchResults = await Promise.all(batchPromises);
        const validMatches = batchResults.filter((match) => match !== null);
        matches.push(...validMatches);

        // Small delay between batches to be respectful to AI service
        if (i + batchSize < candidates.length) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }

      // Sort matches by score (highest first)
      matches.sort((a, b) => b.matchScore - a.matchScore);

      // Take top matches (limit to prevent spam)
      const topMatches = matches.slice(0, 20);

      if (topMatches.length > 0) {
        console.log(`Found ${topMatches.length} good matches for job ${jobId}`);

        // Store match results
        await this.storeMatchResults(jobId, topMatches);

        // Schedule notifications
        await this.agenda.now("send match notifications", {
          jobId,
          matches: topMatches.map((m) => ({
            candidateId: m.candidateId,
            matchScore: m.matchScore,
            matchReasons: m.matchReasons,
          })),
        });
      } else {
        console.log(`No good matches found for job ${jobId}`);
      }
    } catch (error) {
      console.error(`Error in matchCandidatesToJob for ${jobId}:`, error);
      throw error;
    }
  }

  // Update match scores for existing applications
  async updateMatchScores(jobId) {
    try {
      const job = await Job.findById(jobId);
      if (!job || job.status !== "active") {
        return;
      }

      const applications = await Application.find({ jobId })
        .populate("candidateId")
        .limit(50); // Process in batches

      for (const application of applications) {
        try {
          const newScore = await aiService.calculateJobMatch(
            job,
            application.candidateId
          );

          if (Math.abs(application.matchScore - newScore) > 5) {
            // Only update if significant change
            application.matchScore = newScore;
            application.matchReasons = await aiService.getMatchReasons(
              job,
              application.candidateId
            );
            await application.save();
          }
        } catch (error) {
          console.error(
            `Error updating match score for application ${application._id}:`,
            error
          );
        }
      }
    } catch (error) {
      console.error(`Error in updateMatchScores for ${jobId}:`, error);
      throw error;
    }
  }

  // Store match results for future reference
  async storeMatchResults(jobId, matches) {
    try {
      // You could store these in a separate collection for analytics
      // For now, we'll just update the job with match statistics
      const job = await Job.findById(jobId);
      if (job) {
        job.aiMatching = {
          lastRun: new Date(),
          candidatesProcessed: matches.length,
          averageScore:
            matches.reduce((sum, m) => sum + m.matchScore, 0) / matches.length,
          topScore: matches[0]?.matchScore || 0,
        };
        await job.save();
      }
    } catch (error) {
      console.error(`Error storing match results for job ${jobId}:`, error);
    }
  }

  // Send notifications about new matches
  async sendMatchNotifications(jobId, matches) {
    try {
      const job = await Job.findById(jobId).populate("hiringManager recruiter");

      // Here you would integrate with your notification system
      // For now, we'll just log the matches
      console.log(`Job: ${job.title}`);
      console.log(`Top matches:`);

      matches.slice(0, 5).forEach((match, index) => {
        console.log(
          `${index + 1}. Candidate ${match.candidateId} - Score: ${
            match.matchScore
          }%`
        );
        console.log(`   Reasons: ${match.matchReasons.slice(0, 2).join(", ")}`);
      });

      // TODO: Implement actual notifications
      // - Email to hiring manager
      // - In-app notifications
      // - Slack/Teams integration
      // - Dashboard updates
    } catch (error) {
      console.error(
        `Error sending match notifications for job ${jobId}:`,
        error
      );
    }
  }

  // Get job matching status
  async getJobMatchingStatus(jobId) {
    try {
      const jobs = await this.agenda.jobs({
        $or: [
          { name: "match candidates to job", "data.jobId": jobId },
          { name: `update match scores for job ${jobId}` },
        ],
      });

      return {
        hasActiveJobs: jobs.length > 0,
        jobs: jobs.map((job) => ({
          name: job.attrs.name,
          nextRunAt: job.attrs.nextRunAt,
          lastRunAt: job.attrs.lastRunAt,
          lastFinishedAt: job.attrs.lastFinishedAt,
          failCount: job.attrs.failCount,
        })),
      };
    } catch (error) {
      console.error(`Error getting job matching status for ${jobId}:`, error);
      return { hasActiveJobs: false, jobs: [] };
    }
  }
}

module.exports = new AgendaService();
