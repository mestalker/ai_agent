const { Router } = require('express');
const mcpClient = require('../../mcp/client');

const router = Router();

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
 *               tool:
 *                 type: string
 *                 example: "listEmails|summarizeEmails|draftEmail|draftAndSendEmail"
 *               args:
 *                 type: object
 *               input:
 *                 type: string
 *                 example: "Show me unread emails about invoices"
 *     responses:
 *       200:
 *         description: Agent execution result
 *       400:
 *         description: Bad request
 */
router.post('/agent', async (req, res) => {
  try {
    const { tool, args, input } = req.body || {};

    // If explicit tool provided, call it
    if (tool) {
      const result = await mcpClient.callTool('GMAIL', tool, args || {});
      return res.json({ success: true, result });
    }

    // Best-effort routing based on input
    if (!input || typeof input !== 'string') return res.status(400).json({ success: false, error: 'input|string required' });
    const text = input.toLowerCase();

    if (/draft|send/.test(text)) {
      const draft = await mcpClient.callTool('GMAIL','draftEmail',{ to: undefined, subject: 'Draft', contextText: input });
      return res.json({ success: true, result: draft });
    }

    // Default: list then summarize
    const emails = await mcpClient.callTool('GMAIL','listEmails',{ days: 7, isUnread: /unread/.test(text) });
    const summary = await mcpClient.callTool('GMAIL','summarizeEmails',{ messages: emails });
    return res.json({ success: true, result: summary });
  } catch (err) {
    console.error('Gmail agent error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
