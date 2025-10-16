const { Router } = require('express');
const { GmailAgentService } = require('../services/gmail.service');

const router = Router();
const gmailService = new GmailAgentService();

/**
 * @openapi
 * /api/gmail/agent:
 *   post:
 *     summary: Run Gmail AI agent with natural language commands (Admin only)
 *     tags: [Gmail]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               input:
 *                 type: string
 *                 example: "Show me unread emails about invoices"
 *     responses:
 *       200:
 *         description: Agent execution result
 *       401:
 *         description: Unauthorized (missing/invalid token)
 *       403:
 *         description: Forbidden (only admins allowed)
 */
router.post("/agent", (req, res) => {
  const { input } = req.body;
  
  if (!input || typeof input !== 'string') {
    return res.status(400).json({
      success: false,
      error: "Input is required and must be a string"
    });
  }

  gmailService.invoke(input)
    .then(result => res.json(result))
    .catch(error => {
      console.error('Gmail agent error:', error);
      res.status(500).json({
        success: false,
        error: "Internal server error",
        message: error.message
      });
    });
});

module.exports = router;