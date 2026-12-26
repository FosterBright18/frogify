import { describe, expect, it } from 'vitest';
import { extractYouTubeVideoId } from '../server/index.mjs';

describe('extractYouTubeVideoId', () => {
  it('extracts IDs from standard YouTube URL formats', () => {
    expect(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=12')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeVideoId('https://music.youtube.com/watch?v=abc123XYZ_-')).toBe('abc123XYZ_-');
    expect(extractYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeVideoId('https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share')).toBe('dQw4w9WgXcQ');
  });

  it('rejects invalid URLs, non-YouTube domains, and injection attempts', () => {
    expect(extractYouTubeVideoId('')).toBeNull();
    expect(extractYouTubeVideoId('not-a-url')).toBeNull();
    expect(extractYouTubeVideoId('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(extractYouTubeVideoId('https://youtube.com/watch?v=short')).toBeNull();
    expect(extractYouTubeVideoId('https://youtube.com/watch?v=dQw4w9WgXcQ;rm -rf /')).toBeNull();
    expect(extractYouTubeVideoId('javascript:alert(1)')).toBeNull();
  });
});
