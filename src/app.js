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
    // Razorpay's bank/OTP popups must be able to report back, and its checkout checks the referrer.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    contentSecurityPolicy: {
      directives: {
        'img-src': ["'self'", 'data:', 'https:'], // profile photos may be hosted elsewhere
        // Razorpay Checkout (test mode): its script, popup frame and API calls.
        'script-src': ["'self'", 'https://checkout.razorpay.com'],
        'frame-src': ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
        'connect-src': ["'self'", 'https://api.razorpay.com', 'https://lumberjack.razorpay.com'],
      },
    },
  })
);
// Same-origin by default (the frontend is served by this app). Only origins listed in CORS_ORIGIN may
// call the API from another site with cookies; reflecting every origin let any website do so.
app.use(cors({ origin: env.corsOrigins.length ? env.corsOrigins : false, credentials: true }));
app.use(cookieParser());
// rawBody keeps the exact bytes so the Razorpay webhook signature can be checked.
app.use(express.json({ limit: '100kb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
if (env.NODE_ENV !== 'test') app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));

app.use('/api', apiLimiter, apiRoutes);
app.use('/api', notFound);

// Web frontend (also installable on phones as a PWA)
app.use(express.static(path.join(__dirname, '../public')));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
