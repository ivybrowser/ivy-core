// SPDX-License-Identifier: Apache-2.0
// What belongs to one particular build rather than to the code. If you build your own browser on this, change these values first.

/** The name of the app and of its profile folder. */
export const APP_NAME = 'Ivy Core';
/** The app id that a release manifest has to carry. */
export const APP_ID = 'ivy-core';
/** The platform that a release manifest has to carry. */
export const UPDATE_PLATFORM = `${process.platform}-${process.arch}`;
/** The names this browser registers under in Windows. Never change them after a release: people's default browser choice is tied to them. */
export const BROWSER_REGISTRATION = { app: 'Ivy Core', url: 'IvyCoreURL', html: 'IvyCoreHTML', description: 'A browser built on Ivy Core' } as const;
