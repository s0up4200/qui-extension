import { browser } from 'wxt/browser';
import { wantedOptionsTab, type OptionsTab } from '@/lib/storage';

export async function openOptions(tab?: OptionsTab): Promise<void> {
  if (tab) await wantedOptionsTab.setValue(tab);
  await browser.runtime.openOptionsPage();
}
