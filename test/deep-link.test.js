import { describe, expect, it } from 'vitest';

import { parseFileArgument } from '../src/core/deep-link.js';

describe('parseFileArgument', () => {
  it('accepts absolute POSIX paths and encodes them', () => {
    expect(parseFileArgument('/home/me/docs/My Deck.md')).toEqual({
      url: 'file:///home/me/docs/My%20Deck.md',
      path: '/home/me/docs/My Deck.md',
      baseUrl: 'file:///home/me/docs/',
    });
  });

  it('accepts Windows drive paths with either separator', () => {
    const expected = {
      url: 'file:///C:/Users/me/My%20Deck.md',
      path: '/C:/Users/me/My Deck.md',
      baseUrl: 'file:///C:/Users/me/',
    };
    expect(parseFileArgument('C:\\Users\\me\\My Deck.md')).toEqual(expected);
    expect(parseFileArgument('C:/Users/me/My Deck.md')).toEqual(expected);
  });

  it('accepts file URLs and decodes their path', () => {
    expect(parseFileArgument('file:///home/me/a%20b.md')).toEqual({
      url: 'file:///home/me/a%20b.md',
      path: '/home/me/a b.md',
      baseUrl: 'file:///home/me/',
    });
  });

  it('keeps the host of a file URL', () => {
    expect(parseFileArgument('file://server/share/a.md')).toEqual({
      url: 'file://server/share/a.md',
      path: '/share/a.md',
      baseUrl: 'file://server/share/',
    });
  });

  it('accepts Windows UNC paths', () => {
    expect(parseFileArgument('\\\\server\\share\\My Deck.md')).toEqual({
      url: 'file://server/share/My%20Deck.md',
      path: '/share/My Deck.md',
      baseUrl: 'file://server/share/',
    });
  });

  it('rejects relative, empty, remote and directory values', () => {
    expect(parseFileArgument('slides.md')).toBeNull();
    expect(parseFileArgument('./slides.md')).toBeNull();
    expect(parseFileArgument('')).toBeNull();
    expect(parseFileArgument(null)).toBeNull();
    expect(parseFileArgument('https://example.com/a.md')).toBeNull();
    expect(parseFileArgument('/home/me/docs/')).toBeNull();
    expect(parseFileArgument('file:///home/me/docs/')).toBeNull();
    expect(parseFileArgument('file://%')).toBeNull();
    expect(parseFileArgument('/home/me/\uD800.md')).toBeNull();
  });
});
