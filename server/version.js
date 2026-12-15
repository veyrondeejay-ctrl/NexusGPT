import { VERSIONS } from './_lib/version.js';
import { BUILD } from './_lib/buildinfo.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const build = BUILD.commit || process.env.COMMIT_REF || process.env.RENDER_GIT_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA || '';
  res.status(200).json({
    ...VERSIONS,
    build: build ? build.slice(0, 7) : 'local',
    commitMessage: process.env.VERCEL_GIT_COMMIT_MESSAGE || null,
    deploymentId: BUILD.deployId || process.env.VERCEL_DEPLOYMENT_ID || process.env.RENDER_INSTANCE_ID || null,
    builtAt: BUILD.builtAt || null,
    env: BUILD.context || (process.env.RENDER_SERVICE_TYPE ? 'production' : (process.env.VERCEL_ENV || 'development')),
    host: process.env.VERCEL ? 'vercel' : BUILD.context ? 'netlify' : 'local',
    serverTime: new Date().toISOString(),
  });
}
