import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { sendToBackground } from '@/lib/messaging';
import { startPageCheck, type PageSummary } from '@/lib/page-check';
import { fileListAddress } from '@/lib/page-layouts';
import { errorMessage, type RequestResult } from '@/lib/requests';
import type { ClickChoice } from '@/lib/click-targets';

export type PageCheckRun = ({ ok: true } & PageSummary) | { ok: false; error: string };

export type PageCheckMessage =
  | { type: 'page-check-added'; url: string }
  | { type: 'page-check-pick' }
  | { type: 'page-check-targets'; choices: ClickChoice[] }
  | { type: 'page-check-stop' };

export default defineContentScript({
  registration: 'runtime',
  noScriptStartedPostMessage: true,
  async main(ctx): Promise<PageCheckRun> {
    let start: RequestResult<'start-page-check'>;
    try {
      start = await sendToBackground({ type: 'start-page-check' });
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }
    const check = startPageCheck({
      document,
      send: sendToBackground,
      fetchFileList: (torrentId) => fetch(fileListAddress(location.href, torrentId), { credentials: 'include' }),
      ...start,
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      watchNear(onNear) {
        const observer = new IntersectionObserver((entries) => {
          const near = entries.filter((e) => e.isIntersecting).map((e) => e.target);
          for (const row of near) observer.unobserve(row);
          void onNear(near);
        }, { rootMargin: '400px 0px' });
        return { observe: (row) => observer.observe(row), stop: () => observer.disconnect() };
      },
      every(ms, tick) {
        const timer = setInterval(tick, ms);
        return () => clearInterval(timer);
      },
    });

    const onMessage = (message: PageCheckMessage, _sender: unknown, sendResponse: (response: true) => void) => {
      if (message?.type === 'page-check-added') {
        check.recheckLink(message.url);
      } else if (message?.type === 'page-check-targets') {
        check.setClickChoices(message.choices);
      } else if (message?.type === 'page-check-stop') {
        stop();
      } else if (message?.type === 'page-check-pick') {
        sendResponse(true);
        void check.pick()
          .then((result) => sendToBackground({ type: 'save-pick', result }))
          .catch((err) => console.error('Could not save the release name pick:', err));
      }
    };
    const stop = () => {
      browser.runtime.onMessage.removeListener(onMessage);
      check.stop();
    };
    browser.runtime.onMessage.addListener(onMessage);
    ctx.onInvalidated(stop);

    return check.ready.then(
      (summary): PageCheckRun => ({ ok: true, ...summary }),
      (err): PageCheckRun => ({ ok: false, error: errorMessage(err) }),
    );
  },
});
