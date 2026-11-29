import { describe, expect, it } from 'vitest';
import { classifyReplyError } from './replyErrors';

describe('classifyReplyError', () => {
  it.each([
    [new Error('missingApiKey'), 'missingApiKey'],
    [new Error('{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}'), 'invalidApiKey'],
    [Object.assign(new Error('permission denied'), { status: 403 }), 'invalidApiKey'],
    [Object.assign(new Error('Resource has been exhausted'), { status: 429 }), 'quota'],
    [new Error('got status: 429 RESOURCE_EXHAUSTED'), 'quota'],
    [Object.assign(new Error('models/foo is not found'), { status: 404 }), 'modelNotFound'],
    [new Error('Failed to fetch'), 'replyFailed'],
    ['weird', 'replyFailed'],
  ])('%s → %s', (err, expected) => {
    expect(classifyReplyError(err)).toBe(expected);
  });
});
