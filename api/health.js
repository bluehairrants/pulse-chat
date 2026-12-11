// Pulse Chat — infrastructure health check.
// Reports configuration presence only (never secret values).
// This is NOT an application: it exists so the deployment pipeline and the
// durable-service wiring (Postgres / Redis / Blob) can be verified for real.

module.exports = function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }

  const configured = (name) => Boolean(process.env[name] && String(process.env[name]).length > 0);

  const services = {
    postgres: configured('DATABASE_URL') || configured('POSTGRES_URL'),
    redis: configured('REDIS_URL') || configured('UPSTASH_REDIS_REST_URL'),
    blob: configured('BLOB_READ_WRITE_TOKEN'),
    jwt: configured('JWT_SECRET'),
  };

  // Only a fully configured deployment can serve the real app.
  const ready = services.postgres && services.redis && services.blob && services.jwt;

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    ok: true,
    service: 'pulse-chat',
    appDeployed: false,
    durableDataReady: ready,
    services,
    runtime: {
      region: process.env.VERCEL_REGION || null,
      environment: process.env.VERCEL_ENV || null,
    },
    checkedAt: new Date().toISOString(),
  });
};
