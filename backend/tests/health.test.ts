import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

describe('Express app health, security, CORS, and error handling', () => {
  const testApp = createApp(parseEnv({ NODE_ENV: 'test' }));

  describe('GET /health', () => {
    it('returns 200 with status ok, ISO-8601 timestamp, Helmet headers, and no leaked internals', async () => {
      const response = await request(testApp).get('/health');

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toMatch(/application\/json/);
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBeDefined();

      expect(Object.keys(response.body).sort()).toEqual(['status', 'timestamp']);
      expect(response.body.status).toBe('ok');
      expect(typeof response.body.timestamp).toBe('string');
      expect(response.body.timestamp).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/,
      );
      expect(Number.isNaN(Date.parse(response.body.timestamp))).toBe(false);

      const serialized = JSON.stringify(response.body).toLowerCase();
      expect(serialized).not.toContain('database');
      expect(serialized).not.toContain('blockchain');
      expect(serialized).not.toContain('secret');
      expect(serialized).not.toContain('nodeenv');
    });
  });

  describe('unknown routes and error responses', () => {
    it('returns 404 JSON error without stack trace for unknown routes', async () => {
      const response = await request(testApp).get('/unknown-route');

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: {
          code: 'NOT_FOUND',
          message: expect.any(String),
        },
      });
      expect(response.body.stack).toBeUndefined();
      expect(response.body.error.stack).toBeUndefined();
    });

    it('returns 400 JSON error without stack trace for malformed JSON bodies', async () => {
      const response = await request(testApp)
        .post('/health')
        .set('Content-Type', 'application/json')
        .send('{"malformed":');

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: {
          code: 'INVALID_JSON',
          message: expect.any(String),
        },
      });
      expect(response.body.stack).toBeUndefined();
      expect(response.body.error.stack).toBeUndefined();
    });

    it('returns 413 JSON error without stack trace for oversized JSON bodies (>1MB)', async () => {
      const oversizedPayload = JSON.stringify({ payload: 'x'.repeat(1_100_000) });

      const response = await request(testApp)
        .post('/health')
        .set('Content-Type', 'application/json')
        .send(oversizedPayload);

      expect(response.status).toBe(413);
      expect(response.body).toEqual({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: expect.any(String),
        },
      });
      expect(response.body.stack).toBeUndefined();
      expect(response.body.error.stack).toBeUndefined();
    });

    it('returns generic 500 JSON error without leaking message or stack on unexpected errors', async () => {
      const isolatedApp = express();
      isolatedApp.get('/boom', () => {
        throw new Error('SENSITIVE_DB_SECRET_LEAK');
      });
      isolatedApp.use(errorHandler);

      const response = await request(isolatedApp).get('/boom');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error',
        },
      });
      expect(response.body.stack).toBeUndefined();
      expect(response.body.error.stack).toBeUndefined();
      expect(JSON.stringify(response.body)).not.toContain('SENSITIVE_DB_SECRET_LEAK');
    });
  });

  describe('CORS header behavior', () => {
    const corsApp = createApp(
      parseEnv({
        NODE_ENV: 'test',
        FRONTEND_URL: 'https://allowed.example.com',
      }),
    );

    it('sets Access-Control-Allow-Origin for an allowed origin', async () => {
      const response = await request(corsApp)
        .get('/health')
        .set('Origin', 'https://allowed.example.com');

      expect(response.status).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBe('https://allowed.example.com');
      expect(response.headers['access-control-allow-credentials']).toBe('true');
    });

    it('omits Access-Control-Allow-Origin for a disallowed origin', async () => {
      const response = await request(corsApp)
        .get('/health')
        .set('Origin', 'https://disallowed.example.com');

      expect(response.status).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    });
  });
});
