import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function makeFile(content, name, relativePath) {
  const file = new File([content], name, { type: 'text/markdown' });
  Object.defineProperty(file, 'webkitRelativePath', {
    value: relativePath,
    configurable: true,
  });
  return file;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('viewer history navigation', () => {
  it('pushes document links and restores them on back/forward', async () => {
    const html = readFileSync(path.resolve('src/extension/viewer.html'), 'utf8');
    document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)[1];
    window.matchMedia = () => ({ matches: false, addEventListener() {} });
    if (!window.requestAnimationFrame) window.requestAnimationFrame = () => 0;

    await import('../src/viewer/main.js');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await tick();

    const folder = document.getElementById('folder-input');
    const files = [
      makeFile(
        '# Root\n\n[lesson](lessons/01/README.md)\n',
        'README.md',
        'scikit-2/README.md',
      ),
      makeFile(
        '# Lesson One\n\n[back](../../README.md)\n',
        'README.md',
        'scikit-2/lessons/01/README.md',
      ),
    ];
    Object.defineProperty(folder, 'files', { value: files, configurable: true });
    folder.dispatchEvent(new Event('change'));
    await tick();
    await tick();

    expect(document.getElementById('doc-title').textContent).toBe('Root');
    const rootState = window.history.state;
    expect(rootState.markdownMarpReader.path).toBe('scikit-2/README.md');

    const stage = document.getElementById('stage');
    stage.scrollTop = 420;
    document.querySelector('#doc-view a.internal-link').click();
    await tick();
    await tick();
    expect(document.getElementById('doc-title').textContent).toBe('Lesson One');
    expect(stage.scrollTop).toBe(0);
    const lessonState = window.history.state;
    expect(lessonState.markdownMarpReader.path).toBe('scikit-2/lessons/01/README.md');

    stage.scrollTop = 180;
    window.dispatchEvent(new PopStateEvent('popstate', { state: rootState }));
    await tick();
    await tick();
    expect(document.getElementById('doc-title').textContent).toBe('Root');
    expect(stage.scrollTop).toBe(420);

    window.dispatchEvent(new PopStateEvent('popstate', { state: lessonState }));
    await tick();
    await tick();
    expect(document.getElementById('doc-title').textContent).toBe('Lesson One');
    expect(stage.scrollTop).toBe(180);
  });
});
