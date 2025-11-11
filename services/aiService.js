const { GoogleGenerativeAI } = require("@google/generative-ai");

class AIService {
  constructor() {
    this.genAI = new GoogleGenerativeAI(process.env.GOOGLE_AI_API_KEY);
    this.model = this.genAI.getGenerativeModel({ model: "gemini-pro" });
  }

  // Calculate how well a candidate matches a job
  async calculateJobMatch(job, candidate) {
    try {
      const prompt = this.buildMatchPrompt(job, candidate);

      const result = await this.model.generateContent(prompt);
      const response = await result.response;
      const text = response.text();

      // Extract score from response
      const scoreMatch = text.match(/SCORE:\s*(\d+)/i);
      const score = scoreMatch ? parseInt(scoreMatch[1]) : 0;

      // Ensure score is within valid range
      return Math.max(0, Math.min(100, score));
    } catch (error) {
      console.error("Error calculating job match:", error);
      // Return a default score if AI fails
      return this.calculateBasicMatch(job, candidate);
    }
  }

  // Get detailed reasons for the match
  async getMatchReasons(job, candidate) {
    try {
      const prompt = this.buildReasonsPrompt(job, candidate);

      const result = await this.model.generateContent(prompt);
      const response = await result.response;
      const text = response.text();

      // Extract reasons from response
      const reasonsMatch = text.match(/REASONS:\s*(.*?)(?:\n\n|$)/s);
      if (reasonsMatch) {
        return reasonsMatch[1]
          .split("\n")
          .map((reason) => reason.replace(/^[-•*]\s*/, "").trim())
          .filter((reason) => reason.length > 0)
          .slice(0, 5); // Limit to top 5 reasons
      }

      return ["AI analysis completed"];
    } catch (error) {
      console.error("Error getting match reasons:", error);
      return ["Match analysis unavailable"];
    }
  }

  // Build prompt for match scoring
  buildMatchPrompt(job, candidate) {
    const jobSkills = job.skills || [];
    const candidateSkills = candidate.skills || [];
    const jobRequirements = job.requirements || [];

    return `
You are an expert HR AI assistant. Analyze how well this candidate matches the job requirements.

JOB DETAILS:
Title: ${job.title}
Department: ${job.department}
Experience Level: ${job.experienceLevel}
Location: ${job.location}
Remote Work: ${job.remoteWork}
Required Skills: ${jobSkills.join(", ")}
Requirements: ${jobRequirements.join(", ")}
Description: ${job.description}

CANDIDATE PROFILE:
Name: ${candidate.firstName} ${candidate.lastName}
Current Position: ${candidate.currentPosition || "Not specified"}
Location: ${candidate.location || "Not specified"}
Skills: ${candidateSkills.join(", ")}
Experience: ${candidate.experience || "Not specified"}
Education: ${
      candidate.education
        ?.map((edu) => `${edu.degree} from ${edu.institution}`)
        .join(", ") || "Not specified"
    }

ANALYSIS CRITERIA:
1. Skills alignment (40% weight)
2. Experience level match (25% weight)
3. Location/remote work compatibility (15% weight)
4. Education relevance (10% weight)
5. Career progression fit (10% weight)

Please provide a match score from 0-100 where:
- 90-100: Excellent match, highly recommended
- 80-89: Very good match, strong candidate
- 70-79: Good match, worth considering
- 60-69: Fair match, some gaps but potential
- 50-59: Weak match, significant gaps
- 0-49: Poor match, not suitable

Respond with only: SCORE: [number]

Example: SCORE: 85
`;
  }

  // Build prompt for match reasons
  buildReasonsPrompt(job, candidate) {
    const jobSkills = job.skills || [];
    const candidateSkills = candidate.skills || [];

    return `
Analyze why this candidate is a good or poor match for this job. Focus on specific, actionable insights.

JOB: ${job.title} at ${job.department}
Required Skills: ${jobSkills.join(", ")}
Experience Level: ${job.experienceLevel}

CANDIDATE: ${candidate.firstName} ${candidate.lastName}
Current Role: ${candidate.currentPosition || "Not specified"}
Skills: ${candidateSkills.join(", ")}

Provide the top reasons for the match quality. Be specific and mention actual skills, experience, or qualifications.

Format your response as:
REASONS:
- [Specific reason 1]
- [Specific reason 2]
- [Specific reason 3]
- [Specific reason 4]
- [Specific reason 5]

Focus on:
- Skill overlaps or gaps
- Experience level alignment
- Industry/domain expertise
- Location/remote work fit
- Career progression logic
`;
  }

  // Fallback basic matching algorithm
  calculateBasicMatch(job, candidate) {
    let score = 0;

    // Skills matching (40 points max)
    const jobSkills = (job.skills || []).map((s) => s.toLowerCase());
    const candidateSkills = (candidate.skills || []).map((s) =>
      s.toLowerCase()
    );

    if (jobSkills.length > 0) {
      const matchingSkills = candidateSkills.filter((skill) =>
        jobSkills.some(
          (jobSkill) => jobSkill.includes(skill) || skill.includes(jobSkill)
        )
      );
      score += Math.min(40, (matchingSkills.length / jobSkills.length) * 40);
    }

    // Experience level matching (25 points max)
    const experienceLevels = { entry: 1, mid: 2, senior: 3, executive: 4 };
    const jobLevel = experienceLevels[job.experienceLevel] || 2;
    const candidateLevel = this.estimateCandidateLevel(candidate);

    const levelDiff = Math.abs(jobLevel - candidateLevel);
    if (levelDiff === 0) score += 25;
    else if (levelDiff === 1) score += 15;
    else if (levelDiff === 2) score += 5;

    // Location matching (15 points max)
    if (job.remoteWork === "remote") {
      score += 15; // Remote work is always compatible
    } else if (candidate.location && job.location) {
      if (
        candidate.location.toLowerCase().includes(job.location.toLowerCase()) ||
        job.location.toLowerCase().includes(candidate.location.toLowerCase())
      ) {
        score += 15;
      } else {
        score += 5; // Partial credit for different locations
      }
    } else {
      score += 10; // Neutral if location info is missing
    }

    // Education relevance (10 points max)
    if (candidate.education && candidate.education.length > 0) {
      score += 10;
    } else {
      score += 5;
    }

    // Career progression (10 points max)
    if (candidate.currentPosition) {
      score += 10;
    } else {
      score += 5;
    }

    return Math.round(Math.max(0, Math.min(100, score)));
  }

  // Estimate candidate experience level based on profile
  estimateCandidateLevel(candidate) {
    // This is a simplified estimation - in reality you'd use more sophisticated logic
    const position = (candidate.currentPosition || "").toLowerCase();

    if (
      position.includes("senior") ||
      position.includes("lead") ||
      position.includes("principal")
    ) {
      return 3; // senior
    } else if (
      position.includes("junior") ||
      position.includes("intern") ||
      position.includes("entry")
    ) {
      return 1; // entry
    } else if (
      position.includes("manager") ||
      position.includes("director") ||
      position.includes("vp")
    ) {
      return 4; // executive
    } else {
      return 2; // mid
    }
  }

  // Batch process multiple candidates for efficiency
  async batchCalculateMatches(job, candidates) {
    const results = [];
    const batchSize = 5; // Process 5 at a time to avoid rate limits

    for (let i = 0; i < candidates.length; i += batchSize) {
      const batch = candidates.slice(i, i + batchSize);

      const batchPromises = batch.map(async (candidate) => {
        try {
          const score = await this.calculateJobMatch(job, candidate);
          return {
            candidateId: candidate._id,
            score: score,
          };
        } catch (error) {
          console.error(`Error processing candidate ${candidate._id}:`, error);
          return {
            candidateId: candidate._id,
            score: this.calculateBasicMatch(job, candidate),
          };
        }
      });

      const batchResults = await Promise.all(batchPromises);
      results.push(...batchResults);

      // Small delay between batches
      if (i + batchSize < candidates.length) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }

    return results;
  }

  // Analyze job description for better matching
  async analyzeJobDescription(jobDescription) {
    try {
      const prompt = `
Analyze this job description and extract key information for candidate matching:

JOB DESCRIPTION:
${jobDescription}

Extract and return:
1. Required technical skills
2. Soft skills mentioned
3. Experience level indicators
4. Industry/domain knowledge needed
5. Key responsibilities

Format as JSON:
{
  "technicalSkills": ["skill1", "skill2"],
  "softSkills": ["skill1", "skill2"],
  "experienceLevel": "entry|mid|senior|executive",
  "industryKnowledge": ["domain1", "domain2"],
  "keyResponsibilities": ["resp1", "resp2"]
}
`;

      const result = await this.model.generateContent(prompt);
      const response = await result.response;
      const text = response.text();

      try {
        return JSON.parse(text);
      } catch (parseError) {
        console.error("Error parsing AI response:", parseError);
        return null;
      }
    } catch (error) {
      console.error("Error analyzing job description:", error);
      return null;
    }
  }

  // Check if AI service is available
  async healthCheck() {
    try {
      const result = await this.model.generateContent(
        'Hello, respond with "OK" if you can process this.'
      );
      const response = await result.response;
      const text = response.text();
      return text.toLowerCase().includes("ok");
    } catch (error) {
      console.error("AI service health check failed:", error);
      return false;
    }
  }
}

module.exports = new AIService();
