const axios = require("axios");
const Job = require("../models/Job");
const CandidateMatch = require("../models/CandidateMatch");

class N8nService {
  constructor() {
    this.n8nBaseUrl = process.env.N8N_BASE_URL || "http://localhost:5678";
    this.n8nApiKey = process.env.N8N_API_KEY || "";
    this.webhookUrl = process.env.N8N_WEBHOOK_URL || "";
  }

  /**
   * Trigger email outreach workflow in n8n
   * @param {Object} job - Job object
   * @param {Array} matchedCandidates - Array of matched candidates
   * @param {string} batchId - Batch ID for tracking
   */
  async triggerEmailOutreach(job, matchedCandidates, batchId) {
    try {
      console.log(
        `Triggering n8n email workflow for job: ${job._id}, batch: ${batchId}`
      );

      // Prepare data for n8n workflow
      const workflowData = {
        job: {
          id: job._id.toString(),
          title: job.title,
          department: job.department,
          location: job.location,
          description: job.description,
          requirements: job.requirements || [],
          skills: job.skills || [],
          salary: job.salary,
          type: job.type,
          experienceLevel: job.experienceLevel,
          remoteWork: job.remoteWork,
        },
        candidates: matchedCandidates.map((match) => ({
          id: match.candidate._id.toString(),
          name: match.candidate.name,
          email: match.candidate.email,
          position: match.candidate.position,
          skills: match.candidate.skills || [],
          experience: match.candidate.experience,
          location: match.candidate.location,
          matchScore: match.score,
          matchReasons: match.matchReasons,
        })),
        batch: {
          id: batchId,
          timestamp: new Date().toISOString(),
          totalCandidates: matchedCandidates.length,
        },
        webhooks: {
          emailSent: `${
            process.env.API_BASE_URL || "http://localhost:5000"
          }/api/n8n/webhook/email-sent`,
          emailOpened: `${
            process.env.API_BASE_URL || "http://localhost:5000"
          }/api/n8n/webhook/email-opened`,
          emailReplied: `${
            process.env.API_BASE_URL || "http://localhost:5000"
          }/api/n8n/webhook/email-replied`,
          emailBounced: `${
            process.env.API_BASE_URL || "http://localhost:5000"
          }/api/n8n/webhook/email-bounced`,
        },
      };

      // If n8n is configured, send to n8n workflow
      if (this.webhookUrl) {
        const response = await axios.post(this.webhookUrl, workflowData, {
          headers: {
            "Content-Type": "application/json",
            ...(this.n8nApiKey && {
              Authorization: `Bearer ${this.n8nApiKey}`,
            }),
          },
          timeout: 30000, // 30 second timeout
        });

        console.log(`n8n workflow triggered successfully:`, response.status);

        return {
          success: true,
          n8nResponse: response.data,
          batchId,
          candidatesProcessed: matchedCandidates.length,
        };
      } else {
        // Fallback: simulate email sending for development
        console.log(`n8n not configured, simulating email sending...`);

        // Simulate email sending with delay
        await this.simulateEmailSending(job, matchedCandidates, batchId);

        return {
          success: true,
          simulated: true,
          batchId,
          candidatesProcessed: matchedCandidates.length,
        };
      }
    } catch (error) {
      console.error(`Error triggering n8n workflow:`, error);

      // Don't throw error, just log it and continue with simulation
      if (error.code === "ECONNREFUSED" || error.code === "ENOTFOUND") {
        console.log(`n8n not available, falling back to simulation...`);
        await this.simulateEmailSending(job, matchedCandidates, batchId);

        return {
          success: true,
          simulated: true,
          fallback: true,
          batchId,
          candidatesProcessed: matchedCandidates.length,
        };
      }

      throw error;
    }
  }

  /**
   * Simulate email sending for development/testing
   */
  async simulateEmailSending(job, matchedCandidates, batchId) {
    console.log(
      `Simulating email sending for ${matchedCandidates.length} candidates...`
    );

    // Simulate processing delay
    await new Promise((resolve) => setTimeout(resolve, 1000));

    // Simulate email events with realistic timing
    setTimeout(async () => {
      try {
        // Simulate some emails being opened (60-80% open rate)
        const openRate = 0.6 + Math.random() * 0.2;
        const opensCount = Math.floor(matchedCandidates.length * openRate);

        if (opensCount > 0) {
          await this.handleEmailOpened({
            jobId: job._id.toString(),
            batchId,
            count: opensCount,
            simulated: true,
          });
        }

        // Simulate some replies (5-15% reply rate)
        setTimeout(async () => {
          const replyRate = 0.05 + Math.random() * 0.1;
          const repliesCount = Math.floor(matchedCandidates.length * replyRate);

          if (repliesCount > 0) {
            await this.handleEmailReplied({
              jobId: job._id.toString(),
              batchId,
              count: repliesCount,
              simulated: true,
            });
          }
        }, 5000); // Replies come 5 seconds later
      } catch (error) {
        console.error("Error in email simulation:", error);
      }
    }, 2000); // Opens come 2 seconds later

    console.log(`Email simulation initiated for batch: ${batchId}`);
  }

  /**
   * Handle email sent webhook
   */
  async handleEmailSent(data) {
    try {
      const { jobId, batchId, candidateId, emailId, timestamp } = data;

      console.log(
        `Email sent: Job ${jobId}, Candidate ${candidateId}, Batch ${batchId}`
      );

      // Update candidate match record
      if (candidateId) {
        await CandidateMatch.findOneAndUpdate(
          { jobId, candidateId, batchId },
          {
            status: "email_sent",
            emailSentAt: new Date(timestamp || Date.now()),
          }
        );
      }

      // Update job statistics
      const job = await Job.findById(jobId);
      if (job) {
        await job.updateOutreachStats({ sent: 1 });
      }

      return { success: true };
    } catch (error) {
      console.error("Error handling email sent webhook:", error);
      throw error;
    }
  }

  /**
   * Handle email opened webhook
   */
  async handleEmailOpened(data) {
    try {
      const { jobId, batchId, candidateId, count, simulated } = data;

      console.log(
        `Email opened: Job ${jobId}, ${
          simulated ? "Simulated" : "Real"
        } count: ${count || 1}`
      );

      // Update candidate match record if specific candidate
      if (candidateId) {
        await CandidateMatch.findOneAndUpdate(
          { jobId, candidateId, batchId },
          {
            status: "email_opened",
            emailOpenedAt: new Date(),
          }
        );
      }

      // Update job statistics
      const job = await Job.findById(jobId);
      if (job) {
        await job.updateOutreachStats({ opened: count || 1 });
      }

      return { success: true };
    } catch (error) {
      console.error("Error handling email opened webhook:", error);
      throw error;
    }
  }

  /**
   * Handle email replied webhook
   */
  async handleEmailReplied(data) {
    try {
      const { jobId, batchId, candidateId, replyContent, count, simulated } =
        data;

      console.log(
        `Email replied: Job ${jobId}, ${
          simulated ? "Simulated" : "Real"
        } count: ${count || 1}`
      );

      // Update candidate match record if specific candidate
      if (candidateId) {
        await CandidateMatch.findOneAndUpdate(
          { jobId, candidateId, batchId },
          {
            status: "email_replied",
            emailRepliedAt: new Date(),
          }
        );
      }

      // Update job statistics
      const job = await Job.findById(jobId);
      if (job) {
        await job.updateOutreachStats({ replied: count || 1 });
      }

      return { success: true };
    } catch (error) {
      console.error("Error handling email replied webhook:", error);
      throw error;
    }
  }

  /**
   * Handle email bounced webhook
   */
  async handleEmailBounced(data) {
    try {
      const { jobId, batchId, candidateId, bounceReason } = data;

      console.log(
        `Email bounced: Job ${jobId}, Candidate ${candidateId}, Reason: ${bounceReason}`
      );

      // Update candidate match record
      if (candidateId) {
        await CandidateMatch.findOneAndUpdate(
          { jobId, candidateId, batchId },
          {
            status: "email_bounced",
            bounceReason,
          }
        );
      }

      // Update job statistics
      const job = await Job.findById(jobId);
      if (job) {
        await job.updateOutreachStats({ bounced: 1 });
      }

      return { success: true };
    } catch (error) {
      console.error("Error handling email bounced webhook:", error);
      throw error;
    }
  }

  /**
   * Get n8n workflow status
   */
  async getWorkflowStatus(workflowId) {
    try {
      if (!this.n8nApiKey || !this.n8nBaseUrl) {
        return { available: false, reason: "n8n not configured" };
      }

      const response = await axios.get(
        `${this.n8nBaseUrl}/api/v1/workflows/${workflowId}`,
        {
          headers: {
            Authorization: `Bearer ${this.n8nApiKey}`,
          },
          timeout: 5000,
        }
      );

      return {
        available: true,
        workflow: response.data,
      };
    } catch (error) {
      console.error("Error checking n8n workflow status:", error);
      return {
        available: false,
        reason: error.message,
        fallbackMode: true,
      };
    }
  }

  /**
   * Test n8n connection
   */
  async testConnection() {
    try {
      if (!this.webhookUrl) {
        return {
          success: false,
          message: "n8n webhook URL not configured",
          fallbackMode: true,
        };
      }

      // Send a test ping
      const response = await axios.post(
        this.webhookUrl,
        {
          test: true,
          timestamp: new Date().toISOString(),
        },
        {
          headers: {
            "Content-Type": "application/json",
            ...(this.n8nApiKey && {
              Authorization: `Bearer ${this.n8nApiKey}`,
            }),
          },
          timeout: 5000,
        }
      );

      return {
        success: true,
        message: "n8n connection successful",
        response: response.status,
      };
    } catch (error) {
      console.error("n8n connection test failed:", error);
      return {
        success: false,
        message: `n8n connection failed: ${error.message}`,
        fallbackMode: true,
      };
    }
  }
}

module.exports = new N8nService();
