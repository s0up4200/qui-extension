import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { sendToBackground } from '@/lib/messaging';
import { startPageCheck, type PageSummary } from '@/lib/page-check';
import { fileListAddress } from '@/lib/page-layouts';
import { lastPick, siteOf, siteSettings } from '@/lib/page-check-sites';
import { errorMessage } from '@/lib/requests';

export type PageCheckRun = ({ ok: true } & PageSummary) | { ok: false; error: string };

export type PageCheckMessage = { type: 'page-check-added'; url: string } | { type: 'page-check-pick' };

export default defineContentScript({
  registration: 'runtime',
  async main(ctx): Promise<PageCheckRun> {
    const site = siteOf(location.href);
    const { nameSelector } = site ? await siteSettings(site) : { nameSelector: '' };
    const check = startPageCheck({
      document,
      send: sendToBackground,
      fetchFileList: (torrentId) => fetch(fileListAddress(location.href, torrentId), { credentials: 'include' }),
      nameSelector,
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
      } else if (message?.type === 'page-check-pick' && site) {
        sendResponse(true);
        void check.pick().then(async (result) => {
          if (result.ok) await sendToBackground({ type: 'set-name-selector', site, nameSelector: result.selector });
          await lastPick.setValue({ site, ...result });
        }).catch((err) => console.error('Could not save the release name pick:', err));
      }
    };
    browser.runtime.onMessage.addListener(onMessage);
    ctx.onInvalidated(() => {
      browser.runtime.onMessage.removeListener(onMessage);
      check.stop();
    });

    return check.ready.then(
      (summary): PageCheckRun => ({ ok: true, ...summary }),
      (err): PageCheckRun => ({ ok: false, error: errorMessage(err) }),
    );
  },
});
