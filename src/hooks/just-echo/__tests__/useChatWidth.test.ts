import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  CHAT_WIDTH_DEFAULT,
  CHAT_WIDTH_KEY,
  CHAT_WIDTH_MAX,
  CHAT_WIDTH_MIN,
  clampChatWidth,
  useChatWidth,
} from '../useChatWidth';

beforeEach(() => window.localStorage.clear());

describe('clampChatWidth', () => {
  it('keeps values in range and clamps the rest', () => {
    expect(clampChatWidth(500)).toBe(500);
    expect(clampChatWidth(100)).toBe(CHAT_WIDTH_MIN);
    expect(clampChatWidth(9000)).toBe(CHAT_WIDTH_MAX);
    expect(clampChatWidth(Number.NaN)).toBe(CHAT_WIDTH_DEFAULT);
  });
});

describe('useChatWidth', () => {
  it('defaults to 440', () => {
    const { result } = renderHook(() => useChatWidth());
    expect(result.current[0]).toBe(440);
  });

  it('restores a stored width, clamped', () => {
    window.localStorage.setItem(CHAT_WIDTH_KEY, '9999');
    const { result } = renderHook(() => useChatWidth());
    expect(result.current[0]).toBe(CHAT_WIDTH_MAX);
  });

  it('ignores junk in storage', () => {
    window.localStorage.setItem(CHAT_WIDTH_KEY, 'wide');
    const { result } = renderHook(() => useChatWidth());
    expect(result.current[0]).toBe(CHAT_WIDTH_DEFAULT);
  });

  it('clamps and persists a new width', () => {
    const { result } = renderHook(() => useChatWidth());
    act(() => result.current[1](200));
    expect(result.current[0]).toBe(CHAT_WIDTH_MIN);
    expect(window.localStorage.getItem(CHAT_WIDTH_KEY)).toBe(String(CHAT_WIDTH_MIN));
    act(() => result.current[1](512));
    expect(window.localStorage.getItem(CHAT_WIDTH_KEY)).toBe('512');
  });
});
