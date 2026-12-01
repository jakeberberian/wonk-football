'use client';

import { Analytics, type BeforeSendEvent } from '@vercel/analytics/react';

/**
 * Anonymous visitor counts (Vercel Web Analytics, no cookies). The whole app is
 * one web page, so each screen is reported as its own page, such as
 * /path/t01 or /league/trades. Picks are left out of what gets sent, and team
 * names are never in an address.
 */

/** Read when a view is sent, which can be after the script finishes loading. */
let currentScreen = '/';

function withScreenAddress(event: BeforeSendEvent): BeforeSendEvent {
  return { ...event, url: new URL(currentScreen, event.url).toString() };
}

export function PageViews({ screen }: { screen: string }) {
  const path = `/${screen}`;
  currentScreen = path;
  // Groups every team's path together in the dashboard's Routes list.
  const route = path.replace(/\/t\d+$/, '/[team]');
  return <Analytics route={route} path={path} beforeSend={withScreenAddress} />;
}
