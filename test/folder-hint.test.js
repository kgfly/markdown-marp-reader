import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const html = readFileSync(path.resolve('src/extension/viewer.html'), 'utf8');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('folder picker explanation', () => {
  it('explains Chrome’s folder prompt in the page markup', () => {
    expect(html).toContain('id="folder-hint"');
    expect(html).toContain('Upload N files to this site?');
    expect(html).toContain('Nothing is uploaded');
    expect(html).toContain('id="folder-hint-hide"');
  });

  it('shows the hint before the picker and honors dismissal', async () => {
    localStorage.clear();
    document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)[1];
    window.matchMedia = () => ({ matches: false, addEventListener() {} });
    if (!window.requestAnimationFrame) window.requestAnimationFrame = () => 0;

    await import('../src/viewer/main.js');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await tick();

    const dialog = document.getElementById('folder-hint');
    const showModal = vi.fn();
    const close = vi.fn();
    dialog.showModal = showModal;
    dialog.close = close;
    const folderInput = document.getElementById('folder-input');
    const clickSpy = vi.spyOn(folderInput, 'click').mockImplementation(() => {});
    const openFolder = document.getElementById('open-folder');

    openFolder.click();
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(clickSpy).not.toHaveBeenCalled();

    document.getElementById('folder-hint-continue').click();
    expect(close).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    openFolder.click();
    document.getElementById('folder-hint-hide').checked = true;
    document.getElementById('folder-hint-cancel').click();
    expect(close).toHaveBeenCalledTimes(2);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('mmr-folder-hint-dismissed')).toBeNull();

    openFolder.click();
    expect(document.getElementById('folder-hint-hide').checked).toBe(false);
    document.getElementById('folder-hint-hide').checked = true;
    document.getElementById('folder-hint-continue').click();
    expect(clickSpy).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('mmr-folder-hint-dismissed')).toBe('1');

    openFolder.click();
    expect(showModal).toHaveBeenCalledTimes(3);
    expect(clickSpy).toHaveBeenCalledTimes(3);
  });
});
