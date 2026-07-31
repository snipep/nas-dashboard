const express = require('express');
const request = require('supertest');
const { createErrorHandler } = require('../server/middleware/errorHandler');

describe('createErrorHandler', () => {
  test('logs the error and returns a 500 with no stack trace', async () => {
    const errors = [];
    const logger = { error: (obj) => errors.push(obj), info: () => {}, warn: () => {} };

    const app = express();
    app.get('/boom', () => {
      throw new Error('kaboom');
    });
    app.use(createErrorHandler(logger));

    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
    expect(JSON.stringify(res.body)).not.toContain('kaboom');
    expect(errors).toHaveLength(1);
  });
});
