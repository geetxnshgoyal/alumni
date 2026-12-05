const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const apiRoutes = require('./routes');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { apiLimiter } = require('./middleware/rateLimit');

const app = express();

// Render, Railway etc. sit behind a proxy; needed for correct client IPs in rate limiting.
if (env.NODE_ENV === 'production') app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: { 'img-src': ["'self'", 'data:', 'https:'] }, // profile photos may be hosted elsewhere
    },
  })
);
// Same-origin by default (the frontend is served by this app). Only origins listed in CORS_ORIGIN may
// call the API from another site with cookies; reflecting every origin let any website do so.
app.use(cors({ origin: env.corsOrigins.length ? env.corsOrigins : false, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: '100kb' }));
if (env.NODE_ENV !== 'test') app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));

app.use('/api', apiLimiter, apiRoutes);
app.use('/api', notFound);

// Web frontend (also installable on phones as a PWA)
app.use(express.static(path.join(__dirname, '../public')));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
