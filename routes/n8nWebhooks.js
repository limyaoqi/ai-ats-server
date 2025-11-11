const express = require("express");
const n8nService = require("../services/n8nService");

const router = express.Router();

// Middleware to validate webhook requests (optional)
const validateWebhook = (req, res, next) => {
  // Add webhook validation logic here if needed
  // For example, verify webhook signature or API key

  const webhookSecret = process.env.N8N_WEBHOOK_SECRET;
  if (webhookSecret) {
    const providedSecret = req.headers["x-webhook-secret"] || req.body.secret;
    if (providedSecret !== webhookSecret) {
      return res.status(401).json({
        success: false,
        message: "Invalid webhook secret",
      });
    }
  }

  next();
};

/**
 * Email sent webhook
 * Called when n8n successfully sends an email
 */
router.post("/email-sent", validateWebhook, async (req, res) => {
  try {
    const { jobId, batchId, candidateId, emailId, timestamp } = req.body;

    if (!jobId || !batchId) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields: jobId, batchId",
      });
    }

    await n8nService.handleEmailSent({
      jobId,
      batchId,
      candidateId,
      emailId,
      timestamp,
    });

    res.json({
      success: true,
      message: "Email sent event processed",
    });
  } catch (error) {
    console.error("Error processing email sent webhook:", error);
    res.status(500).json({
      success: false,
      message: "Error processing webhook",
      error: error.message,
    });
  }
});

/**
 * Email opened webhook
 * Called when a candidate opens an email
 */
router.post("/email-opened", validateWebhook, async (req, res) => {
  try {
    const { jobId, batchId, candidateId, timestamp, userAgent, ipAddress } =
      req.body;

    if (!jobId || !batchId) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields: jobId, batchId",
      });
    }

    await n8nService.handleEmailOpened({
      jobId,
      batchId,
      candidateId,
      timestamp,
      userAgent,
      ipAddress,
    });

    res.json({
      success: true,
      message: "Email opened event processed",
    });
  } catch (error) {
    console.error("Error processing email opened webhook:", error);
    res.status(500).json({
      success: false,
      message: "Error processing webhook",
      error: error.message,
    });
  }
});

/**
 * Email replied webhook
 * Called when a candidate replies to an email
 */
router.post("/email-replied", validateWebhook, async (req, res) => {
  try {
    const {
      jobId,
      batchId,
      candidateId,
      replyContent,
      replySubject,
      timestamp,
      fromEmail,
    } = req.body;

    if (!jobId || !batchId) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields: jobId, batchId",
      });
    }

    await n8nService.handleEmailReplied({
      jobId,
      batchId,
      candidateId,
      replyContent,
      replySubject,
      timestamp,
      fromEmail,
    });

    res.json({
      success: true,
      message: "Email reply event processed",
    });
  } catch (error) {
    console.error("Error processing email replied webhook:", error);
    res.status(500).json({
      success: false,
      message: "Error processing webhook",
      error: error.message,
    });
  }
});

/**
 * Email bounced webhook
 * Called when an email bounces
 */
router.post("/email-bounced", validateWebhook, async (req, res) => {
  try {
    const { jobId, batchId, candidateId, bounceReason, bounceType, timestamp } =
      req.body;

    if (!jobId || !batchId) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields: jobId, batchId",
      });
    }

    await n8nService.handleEmailBounced({
      jobId,
      batchId,
      candidateId,
      bounceReason,
      bounceType,
      timestamp,
    });

    res.json({
      success: true,
      message: "Email bounce event processed",
    });
  } catch (error) {
    console.error("Error processing email bounced webhook:", error);
    res.status(500).json({
      success: false,
      message: "Error processing webhook",
      error: error.message,
    });
  }
});

/**
 * Batch status webhook
 * Called when n8n completes processing a batch
 */
router.post("/batch-completed", validateWebhook, async (req, res) => {
  try {
    const { jobId, batchId, totalSent, totalFailed, completedAt, errors } =
      req.body;

    if (!jobId || !batchId) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields: jobId, batchId",
      });
    }

    console.log(
      `Batch completed: Job ${jobId}, Batch ${batchId}, Sent: ${totalSent}, Failed: ${totalFailed}`
    );

    // Update job with final batch statistics
    const Job = require("../models/Job");
    const job = await Job.findById(jobId);

    if (job) {
      // Update outreach completion status
      job.outreach.totalSent = totalSent;
      job.outreach.completedAt = new Date(completedAt || Date.now());

      if (errors && errors.length > 0) {
        job.outreach.errors = errors;
      }

      await job.save();
    }

    res.json({
      success: true,
      message: "Batch completion processed",
    });
  } catch (error) {
    console.error("Error processing batch completion webhook:", error);
    res.status(500).json({
      success: false,
      message: "Error processing webhook",
      error: error.message,
    });
  }
});

/**
 * Test webhook endpoint
 * For testing n8n connectivity
 */
router.post("/test", (req, res) => {
  console.log("n8n test webhook received:", req.body);

  res.json({
    success: true,
    message: "Test webhook received successfully",
    timestamp: new Date().toISOString(),
    receivedData: req.body,
  });
});

/**
 * Get webhook status and configuration
 */
router.get("/status", async (req, res) => {
  try {
    const connectionTest = await n8nService.testConnection();

    res.json({
      success: true,
      n8nStatus: connectionTest,
      webhookEndpoints: {
        emailSent: "/api/n8n/webhook/email-sent",
        emailOpened: "/api/n8n/webhook/email-opened",
        emailReplied: "/api/n8n/webhook/email-replied",
        emailBounced: "/api/n8n/webhook/email-bounced",
        batchCompleted: "/api/n8n/webhook/batch-completed",
        test: "/api/n8n/webhook/test",
      },
      configuration: {
        webhookSecret: !!process.env.N8N_WEBHOOK_SECRET,
        n8nBaseUrl: !!process.env.N8N_BASE_URL,
        n8nApiKey: !!process.env.N8N_API_KEY,
        webhookUrl: !!process.env.N8N_WEBHOOK_URL,
      },
    });
  } catch (error) {
    console.error("Error getting webhook status:", error);
    res.status(500).json({
      success: false,
      message: "Error getting webhook status",
      error: error.message,
    });
  }
});

module.exports = router;
