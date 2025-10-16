const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const swaggerUi = require('swagger-ui-express');
const swaggerJsdoc = require('swagger-jsdoc');
const adminRoutes = require('./routes/admin.route');
const gmailRoutes = require('./routes/gmail.route');
const { errorHandler } = require('./middlewares/error');
const logger = require('./utils/logger');

const app = express();

const specs = swaggerJsdoc({
  definition: {
    openapi: '3.0.0',
    info: { title: 'Kozi API', version: '1.0.0' },
    servers: [{ url: process.env.API_BASE_URL || 'http://localhost:5030' }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
    },
    security: [{ bearerAuth: [] }],
  },
  apis: ['./src/routes/*.js'],
});

app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(specs));

app.use(helmet());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => res.json({ status: 'ok' }));
app.use('/api/admin', adminRoutes);
app.use('/api/gmail', gmailRoutes);

app.use(errorHandler);

process.on('unhandledRejection', (e) => logger.error({ msg: 'unhandledRejection', e }));
process.on('uncaughtException', (e) => logger.error({ msg: 'uncaughtException', e }));

module.exports = app;
