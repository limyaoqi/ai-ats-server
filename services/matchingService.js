const Job = require("../models/Job");
const Candidate = require("../models/Candidate");
const MatchingConfig = require("../models/MatchingConfig");
const { v4: uuidv4 } = require("uuid");

class MatchingService {
  /**
   * Process AI matching for a job using Gemini
   * @param {string} jobId - Job ID to process
   */
  static async processJobMatching(jobId) {
    const geminiService = require("./geminiService");
    try {
      console.log(`Starting Gemini AI matching for job: ${jobId}`);

      // Get the job
      const job = await Job.findById(jobId);
      if (!job) throw new Error(`Job not found: ${jobId}`);
      if (job.status !== "active")
        throw new Error(`Job is not active: ${jobId}`);

      await job.startMatching();

      // Get all active candidates
      const candidates = await Candidate.find({
        status: "active",
        email: { $exists: true, $ne: "" },
      });
      console.log(`Found ${candidates.length} active candidates to evaluate`);

      // Prepare batch prompt for Gemini
      const jobProfile = {
        title: job.title,
        description: job.description,
        skills: job.skills,
        requirements: job.requirements,
        location: job.location,
        experienceLevel: job.experienceLevel,
        type: job.type,
        remoteWork: job.remoteWork,
      };
      const candidateProfiles = candidates.map((c) => ({
        name: c.name,
        email: c.email,
        phone: c.phone,
        location: c.location,
        position: c.position,
        experience: c.experience,
        skills: c.skills,
        summary: c.summary,
        education: c.education,
        workHistory: c.workHistory,
        linkedinUrl: c.linkedinUrl,
        portfolioUrl: c.portfolioUrl,
        expectedSalary: c.expectedSalary,
        availability: c.availability,
      }));

      // Gemini batch prompt
      const prompt = `You are an AI for an Applicant Tracking System. Match the following job to the best candidates. For each candidate, return a JSON object with: email, name, matchScore (1-100), and matchReasons (array of strings). Only return a JSON array of results, no extra text.\n\nJob:\n${JSON.stringify(
        jobProfile,
        null,
        2
      )}\n\nCandidates:\n${JSON.stringify(candidateProfiles, null, 2)}\n`;

      // Call Gemini
      const result = await geminiService.model.generateContent(prompt);
      const response = await result.response;
      let text = response.text().trim();
      text = text
        .replace(/```json\n?/g, "")
        .replace(/```\n?/g, "")
        .trim();
      let matchedCandidates = [];
      try {
        matchedCandidates = JSON.parse(text);
      } catch (err) {
        console.error("Gemini JSON parse error:", err, text);
        throw new Error("Failed to parse Gemini AI response");
      }

      // Store matched candidates in job.matching.matchedCandidates
      job.matching.matchedCandidates = matchedCandidates;
      await job.completeMatching(matchedCandidates.length);

      console.log(
        `Gemini matched ${matchedCandidates.length} candidates for job: ${job.title}`
      );

      // Show candidate ID and name after matching
      for (const match of matchedCandidates) {
        const candidate = await Candidate.findOne({ email: match.email });
        if (candidate) {
          console.log(
            `Matched Candidate: ${candidate.name} (ID: ${candidate._id})`
          );
        }
      }

      // Create Application records for matched candidates, avoiding duplicates
      const Application = require("../models/Application");
      for (const match of matchedCandidates) {
        const candidate = await Candidate.findOne({ email: match.email });
        if (!candidate) continue;
        // Check if Application already exists
        const exists = await Application.findOne({
          jobId: job._id,
          candidateId: candidate._id,
        });
        if (!exists) {
          await Application.create({
            jobId: job._id,
            candidateId: candidate._id,
            matchScore: match.matchScore || match.score || 0,
            status: "applied",
          });
        }
      }

      return {
        success: true,
        jobId,
        candidatesMatched: matchedCandidates.length,
        matchedCandidates,
      };
    } catch (error) {
      console.error(`Error in Gemini AI matching for job ${jobId}:`, error);
      try {
        const job = await Job.findById(jobId);
        if (job) {
          job.matching.status = "error";
          job.matching.errorMessage = error.message;
          await job.save();
        }
      } catch (updateError) {
        console.error(`Error updating job matching status:`, updateError);
      }
      throw error;
    }
  }
  /**
   * Process AI matching for a job
   * @param {string} jobId - Job ID to process
   */

  /**
   * Match candidates to a job using enhanced AI logic
   * @param {Object} job - Job object
   * @param {Array} candidates - Array of candidate objects
   * @param {Object} config - Matching configuration object
   * @returns {Array} - Array of matched candidates with scores
   */
  static matchCandidates(job, candidates, config) {
    const jobSkills = job.skills || [];
    const jobTitle = job.title.toLowerCase();
    const jobDescription = job.description.toLowerCase();
    const jobRequirements = (job.requirements || []).join(" ").toLowerCase();
    const jobResponsibilities = (job.responsibilities || [])
      .join(" ")
      .toLowerCase();

    const matchedCandidates = [];

    candidates.forEach((candidate) => {
      let score = 0;
      let matchReasons = [];
      let detailedScores = {};

      // Use configuration weights
      const weights = config.weights;

      // 1. Skills matching - Enhanced
      const skillsResult = this.matchSkills(
        jobSkills,
        candidate.skills || [],
        config.skillsConfig
      );
      score += skillsResult.score * weights.skills;
      detailedScores.skills = skillsResult.score * weights.skills;
      if (skillsResult.matches.length > 0) {
        matchReasons.push(
          `${
            skillsResult.matches.length
          } matching skills: ${skillsResult.matches.slice(0, 3).join(", ")}${
            skillsResult.matches.length > 3 ? "..." : ""
          }`
        );
      }

      // 2. Position/Title matching - Enhanced
      const titleResult = this.matchTitle(
        jobTitle,
        candidate.position || "",
        jobDescription
      );
      score += titleResult.score * weights.title;
      detailedScores.title = titleResult.score * weights.title;
      if (titleResult.score > 0.3) {
        matchReasons.push(titleResult.reason);
      }

      // 3. Experience level matching - Enhanced
      const experienceResult = this.matchExperienceEnhanced(
        job.experienceLevel,
        candidate.experience || "",
        candidate.workHistory || [],
        config.experienceConfig
      );
      score += experienceResult.score * weights.experience;
      detailedScores.experience = experienceResult.score * weights.experience;
      if (experienceResult.score > 0.5) {
        matchReasons.push(experienceResult.reason);
      }

      // 4. Education matching
      const educationResult = this.matchEducation(
        jobRequirements,
        candidate.education || []
      );
      score += educationResult.score * weights.education;
      detailedScores.education = educationResult.score * weights.education;
      if (educationResult.score > 0.3) {
        matchReasons.push(educationResult.reason);
      }

      // 5. Location matching
      const locationResult = this.matchLocationEnhanced(
        job.location,
        candidate.location,
        job.remoteWork
      );
      score += locationResult.score * weights.location;
      detailedScores.location = locationResult.score * weights.location;
      if (locationResult.score > 0.5) {
        matchReasons.push(locationResult.reason);
      }

      // 6. Salary expectation matching
      const salaryResult = this.matchSalary(
        job.salary,
        candidate.expectedSalary
      );
      score += salaryResult.score * weights.salary;
      detailedScores.salary = salaryResult.score * weights.salary;
      if (salaryResult.score > 0.5) {
        matchReasons.push(salaryResult.reason);
      }

      // Bonus factors
      const bonusResult = this.calculateBonusFactors(
        job,
        candidate,
        jobDescription,
        jobRequirements,
        config.bonusFactors
      );
      score += bonusResult.score;
      detailedScores.bonus = bonusResult.score;
      matchReasons.push(...bonusResult.reasons);

      // Quality threshold from configuration
      if (score >= config.thresholds.minimumScore) {
        matchedCandidates.push({
          candidate,
          score: Math.round(Math.min(score, 100)), // Cap at 100
          matchReasons: matchReasons.filter((r) => r), // Remove empty reasons
          detailedScores,
          jobId: job._id,
        });
      }
    });

    // Enhanced sorting: prioritize high scores but also consider diversity
    const sortedCandidates = matchedCandidates.sort((a, b) => {
      // Primary sort by score
      if (Math.abs(a.score - b.score) > 5) {
        return b.score - a.score;
      }

      // Secondary sort by number of matching skills for similar scores
      const aSkillCount = a.detailedScores.skills || 0;
      const bSkillCount = b.detailedScores.skills || 0;
      return bSkillCount - aSkillCount;
    });

    // Return top matches with score distribution
    return this.selectDiverseMatches(sortedCandidates, 100);
  }

  /**
   * Enhanced skills matching with fuzzy logic and synonyms
   */
  static matchSkills(jobSkills, candidateSkills, skillsConfig = {}) {
    if (!jobSkills.length || !candidateSkills.length) {
      return { score: 0, matches: [] };
    }

    const skillSynonyms = {
      javascript: ["js", "ecmascript", "node.js", "nodejs"],
      python: ["py", "django", "flask", "fastapi"],
      react: ["reactjs", "react.js"],
      angular: ["angularjs", "angular.js"],
      vue: ["vuejs", "vue.js"],
      css: ["css3", "styling", "sass", "scss", "less"],
      html: ["html5", "markup"],
      sql: ["mysql", "postgresql", "sqlite", "database"],
      aws: ["amazon web services", "cloud"],
      docker: ["containerization", "containers"],
      kubernetes: ["k8s", "orchestration"],
      git: ["version control", "github", "gitlab"],
    };

    const matches = [];
    const candidateSkillsLower = candidateSkills.map((s) => s.toLowerCase());

    jobSkills.forEach((jobSkill) => {
      const jobSkillLower = jobSkill.toLowerCase();

      // Direct match
      const directMatch = candidateSkillsLower.find(
        (cs) =>
          cs === jobSkillLower ||
          cs.includes(jobSkillLower) ||
          jobSkillLower.includes(cs)
      );

      if (directMatch) {
        matches.push(jobSkill);
        return;
      }

      // Synonym match
      const synonyms = skillSynonyms[jobSkillLower] || [];
      const synonymMatch = candidateSkillsLower.find((cs) =>
        synonyms.some((syn) => cs.includes(syn) || syn.includes(cs))
      );
      if (synonymMatch) {
        matches.push(jobSkill);
      }
    });

    // Calculate score with diminishing returns for too many skills
    const matchRatio = matches.length / jobSkills.length;
    const score = Math.min(matchRatio * 1.2, 1); // Slight bonus for good matches

    return { score, matches };
  }

  /**
   * Enhanced experience matching with work history analysis
   */
  static matchExperienceEnhanced(
    jobLevel,
    candidateExperience,
    workHistory,
    experienceConfig = {}
  ) {
    // Extract years from experience text
    const experienceText = candidateExperience.toLowerCase();
    const yearMatch = experienceText.match(/(\d+)\s*(?:years?|yrs?)/);
    let years = yearMatch ? parseInt(yearMatch[1]) : 0;

    // If no years in experience text, calculate from work history
    if (years === 0 && workHistory.length > 0) {
      const totalMonths = workHistory.reduce((total, job) => {
        if (job.startDate && job.endDate) {
          const start = new Date(job.startDate);
          const end = new Date(job.endDate);
          return (
            total + Math.max(0, (end - start) / (1000 * 60 * 60 * 24 * 30))
          );
        }
        return total;
      }, 0);
      years = Math.floor(totalMonths / 12);
    }

    let score = 0;
    let reason = "";

    switch (jobLevel) {
      case "entry":
        if (years <= 2) {
          score = 1;
          reason = "Perfect entry-level experience";
        } else if (years <= 4) {
          score = 0.7;
          reason = "Suitable entry-level experience";
        } else {
          score = 0.3;
          reason = "Overqualified for entry-level";
        }
        break;
      case "mid":
        if (years >= 2 && years <= 6) {
          score = 1;
          reason = "Perfect mid-level experience";
        } else if (years <= 8 || years >= 1) {
          score = 0.7;
          reason = "Suitable mid-level experience";
        } else {
          score = 0.3;
          reason = "Experience mismatch";
        }
        break;
      case "senior":
        if (years >= 5) {
          score = 1;
          reason = "Perfect senior-level experience";
        } else if (years >= 3) {
          score = 0.7;
          reason = "Suitable senior-level experience";
        } else {
          score = 0.3;
          reason = "Insufficient senior experience";
        }
        break;
      case "executive":
        if (years >= 10) {
          score = 1;
          reason = "Perfect executive-level experience";
        } else if (years >= 7) {
          score = 0.7;
          reason = "Suitable executive experience";
        } else {
          score = 0.3;
          reason = "Insufficient executive experience";
        }
        break;
      default:
        score = 0.5;
        reason = "Experience level unclear";
    }

    return { score, reason };
  }

  /**
   * Education matching
   */
  static matchEducation(jobRequirements, candidateEducation) {
    if (!candidateEducation.length) {
      return { score: 0.5, reason: "" }; // Neutral if no education info
    }

    const requirements = jobRequirements.toLowerCase();
    let score = 0.5; // Base score
    let reason = "";

    // Check for degree requirements
    const degreeKeywords = ["bachelor", "master", "phd", "doctorate", "degree"];
    const hasDegreRequirement = degreeKeywords.some((kw) =>
      requirements.includes(kw)
    );

    if (hasDegreRequirement) {
      const candidateDegrees = candidateEducation.map((edu) =>
        (edu.degree || "").toLowerCase()
      );

      if (
        candidateDegrees.some(
          (deg) => deg.includes("master") || deg.includes("mba")
        )
      ) {
        score = 1;
        reason = "Advanced degree";
      } else if (candidateDegrees.some((deg) => deg.includes("bachelor"))) {
        score = 0.8;
        reason = "Bachelor's degree";
      } else if (candidateDegrees.some((deg) => deg.includes("associate"))) {
        score = 0.6;
        reason = "Associate degree";
      }
    }

    // Check for specific field requirements
    const fieldKeywords = [
      "computer science",
      "engineering",
      "business",
      "design",
      "marketing",
    ];
    fieldKeywords.forEach((field) => {
      if (requirements.includes(field)) {
        const hasFieldMatch = candidateEducation.some(
          (edu) =>
            (edu.degree || "").toLowerCase().includes(field) ||
            (edu.school || "").toLowerCase().includes(field)
        );
        if (hasFieldMatch) {
          score = Math.min(score + 0.2, 1);
          reason = reason
            ? `${reason}, relevant field`
            : "Relevant field of study";
        }
      }
    });

    return { score, reason };
  }

  /**
   * Enhanced location matching
   */
  static matchLocationEnhanced(jobLocation, candidateLocation, remoteWork) {
    // Remote work gets full score
    if (remoteWork === "remote") {
      return { score: 1, reason: "Remote work available" };
    }

    if (remoteWork === "hybrid") {
      return { score: 0.9, reason: "Hybrid work available" };
    }

    if (!candidateLocation || !jobLocation) {
      return { score: 0.3, reason: "" }; // Neutral if location unknown
    }

    const candLoc = candidateLocation.toLowerCase();
    const jobLoc = jobLocation.toLowerCase();

    // Exact match
    if (candLoc === jobLoc) {
      return { score: 1, reason: "Same location" };
    }

    // City/state matching
    if (candLoc.includes(jobLoc) || jobLoc.includes(candLoc)) {
      return { score: 0.8, reason: "Same area" };
    }

    // Check for same city/state parts
    const candParts = candLoc.split(/[,\s]+/).filter((p) => p.length > 2);
    const jobParts = jobLoc.split(/[,\s]+/).filter((p) => p.length > 2);

    for (const candPart of candParts) {
      for (const jobPart of jobParts) {
        if (candPart === jobPart) {
          return { score: 0.6, reason: "Same region" };
        }
      }
    }

    return { score: 0.2, reason: "" };
  }

  /**
   * Salary expectation matching
   */
  static matchSalary(jobSalary, candidateExpectedSalary) {
    if (
      !jobSalary ||
      (!jobSalary.min && !jobSalary.max) ||
      !candidateExpectedSalary
    ) {
      return { score: 0.5, reason: "" }; // Neutral if no salary info
    }

    // Extract salary number from candidate expectation
    const salaryMatch = candidateExpectedSalary.match(
      /\$?(\d+(?:,\d{3})*(?:\.\d{2})?)/
    );
    if (!salaryMatch) {
      return { score: 0.5, reason: "" };
    }

    const expectedSalary = parseInt(salaryMatch[1].replace(/,/g, ""));
    const jobMin = jobSalary.min || 0;
    const jobMax = jobSalary.max || jobMin * 1.5;

    if (expectedSalary >= jobMin && expectedSalary <= jobMax) {
      return { score: 1, reason: "Salary expectation matches" };
    }

    // Check if close to range
    const tolerance = (jobMax - jobMin) * 0.2; // 20% tolerance
    if (
      expectedSalary >= jobMin - tolerance &&
      expectedSalary <= jobMax + tolerance
    ) {
      return { score: 0.7, reason: "Salary expectation close" };
    }

    return { score: 0.3, reason: "" };
  }

  /**
   * Calculate bonus factors
   */
  static calculateBonusFactors(
    job,
    candidate,
    jobDescription,
    jobRequirements,
    bonusConfig = {}
  ) {
    let bonusScore = 0;
    const reasons = [];

    // Recent activity bonus
    if (
      candidate.lastUpdated &&
      new Date() - new Date(candidate.lastUpdated) < 30 * 24 * 60 * 60 * 1000
    ) {
      bonusScore += 2;
      reasons.push("Recently active profile");
    }

    // LinkedIn profile bonus
    if (candidate.linkedinUrl) {
      bonusScore += 1;
      reasons.push("LinkedIn profile available");
    }

    // Portfolio bonus for relevant roles
    if (
      candidate.portfolioUrl &&
      (jobDescription.includes("design") || jobDescription.includes("frontend"))
    ) {
      bonusScore += 2;
      reasons.push("Portfolio available");
    }

    // Availability bonus
    if (
      candidate.availability &&
      candidate.availability.toLowerCase().includes("immediate")
    ) {
      bonusScore += 3;
      reasons.push("Immediately available");
    }

    // Summary quality bonus
    if (candidate.summary && candidate.summary.length > 100) {
      bonusScore += 1;
      reasons.push("Detailed profile summary");
    }

    return { score: bonusScore, reasons };
  }

  /**
   * Select diverse matches to avoid bias
   */
  static selectDiverseMatches(sortedCandidates, maxCount) {
    if (sortedCandidates.length <= maxCount) {
      return sortedCandidates;
    }

    const selected = [];
    const scoreRanges = {
      excellent: sortedCandidates.filter((c) => c.score >= 80),
      good: sortedCandidates.filter((c) => c.score >= 60 && c.score < 80),
      fair: sortedCandidates.filter((c) => c.score >= 40 && c.score < 60),
      minimal: sortedCandidates.filter((c) => c.score < 40),
    };

    // Distribute selections across score ranges
    const distribution = {
      excellent: Math.min(
        scoreRanges.excellent.length,
        Math.floor(maxCount * 0.4)
      ),
      good: Math.min(scoreRanges.good.length, Math.floor(maxCount * 0.35)),
      fair: Math.min(scoreRanges.fair.length, Math.floor(maxCount * 0.2)),
      minimal: Math.min(
        scoreRanges.minimal.length,
        Math.floor(maxCount * 0.05)
      ),
    };

    // Fill remaining slots with best candidates
    const totalDistributed = Object.values(distribution).reduce(
      (a, b) => a + b,
      0
    );
    const remaining = maxCount - totalDistributed;

    Object.keys(distribution).forEach((range) => {
      selected.push(...scoreRanges[range].slice(0, distribution[range]));
    });

    // Add remaining best candidates
    const remainingCandidates = sortedCandidates.filter(
      (c) => !selected.includes(c)
    );
    selected.push(...remainingCandidates.slice(0, remaining));

    return selected.slice(0, maxCount);
  }

  /**
   * Legacy method - kept for compatibility
   */
  static matchExperience(jobLevel, candidateExperience) {
    const result = this.matchExperienceEnhanced(
      jobLevel,
      candidateExperience,
      []
    );
    return result.score;
  }

  /**
   * Legacy method - kept for compatibility
   */
  static matchLocation(candidateLocation, jobLocation) {
    const result = this.matchLocationEnhanced(
      jobLocation,
      candidateLocation,
      "on-site"
    );
    return result.score;
  }

  /**
   * Check if two positions are similar (enhanced)
   */
  static similarPositions(pos1, pos2) {
    const result = this.matchTitle(pos1, pos2, "");
    return result.score > 0.5;
  }

  /**
   * Trigger email outreach for matched candidates
   * @param {Object} job - Job object
   * @param {Array} matchedCandidates - Array of matched candidates
   */
  static async triggerEmailOutreach(job, matchedCandidates) {
    try {
      console.log(
        `Triggering email outreach for ${matchedCandidates.length} candidates`
      );

      // Generate batch ID for this outreach
      const batchId = uuidv4();

      // Update job with outreach info
      job.outreach.batchId = batchId;
      job.outreach.sentAt = new Date();
      job.outreach.totalSent = matchedCandidates.length;

      // Create candidate match records (for tracking)
      const CandidateMatch = require("../models/CandidateMatch");

      const matchRecords = matchedCandidates.map((match) => ({
        jobId: job._id,
        candidateId: match.candidate._id,
        matchScore: match.score,
        matchReasons: match.matchReasons,
        detailedScores: match.detailedScores,
        batchId: batchId,
        status: "matched", // Will be updated to email_sent by n8n webhook
      }));

      await CandidateMatch.insertMany(matchRecords);

      // Save job changes
      await job.save();

      // Trigger n8n email workflow
      const n8nService = require("./n8nService");
      const n8nResult = await n8nService.triggerEmailOutreach(
        job,
        matchedCandidates,
        batchId
      );

      console.log(
        `Email outreach ${
          n8nResult.simulated ? "simulated" : "triggered"
        } for job: ${job._id}, batch: ${batchId}`
      );

      return {
        batchId,
        emailsTriggered: matchedCandidates.length,
        n8nResult,
      };
    } catch (error) {
      console.error("Error triggering email outreach:", error);
      throw error;
    }
  }

  /**
   * Update email tracking stats (called by n8n webhooks)
   * @param {string} jobId - Job ID
   * @param {string} batchId - Email batch ID
   * @param {Object} stats - Email stats to update
   */
  static async updateEmailStats(jobId, batchId, stats) {
    try {
      const job = await Job.findById(jobId);
      if (!job || job.outreach.batchId !== batchId) {
        throw new Error(`Invalid job or batch ID: ${jobId}/${batchId}`);
      }

      await job.updateOutreachStats(stats);

      console.log(`Updated email stats for job ${jobId}:`, stats);

      return { success: true };
    } catch (error) {
      console.error("Error updating email stats:", error);
      throw error;
    }
  }

  /**
   * Get matching statistics for a job
   * @param {string} jobId - Job ID
   */
  static async getMatchingStats(jobId) {
    try {
      const job = await Job.findById(jobId);
      if (!job) {
        throw new Error(`Job not found: ${jobId}`);
      }

      const CandidateMatch = require("../models/CandidateMatch");

      // Get detailed match statistics
      const matchStats = await CandidateMatch.aggregate([
        { $match: { jobId: job._id } },
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
            avgScore: { $avg: "$matchScore" },
          },
        },
      ]);

      return {
        job: {
          id: job._id,
          title: job.title,
          status: job.status,
        },
        matching: job.matching,
        outreach: job.outreach,
        detailedStats: matchStats,
      };
    } catch (error) {
      console.error("Error getting matching stats:", error);
      throw error;
    }
  }
}

module.exports = MatchingService;
