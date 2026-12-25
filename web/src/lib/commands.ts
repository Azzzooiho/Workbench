// SPDX-License-Identifier: AGPL-3.0-or-later

/** Commands to type on the server. They are the same in every language. */
export const RESTORE = 'sudo workbench restore workbench-backup.zip'
export const SECURE_ADDRESS = 'sudo workbench secure-address'
export const RESET_PASSWORD = 'sudo workbench reset-password'
export const UPDATE_STATUS = 'sudo journalctl -u workbench-update -n 30'
