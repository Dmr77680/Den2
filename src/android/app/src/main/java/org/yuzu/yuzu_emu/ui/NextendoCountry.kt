// SPDX-FileCopyrightText: 2026 DEN
// SPDX-License-Identifier: GPL-3.0-or-later

// DEN_FLAG: the Mario Kart 8 Deluxe flag now comes from the Nextendo profile (country chosen on
// nextendo.network), sent to the game by the account service. The old ExeFS flag mods patched the
// same code and would hide the profile country, so they are removed at startup.

package org.yuzu.yuzu_emu.ui

import java.io.File
import org.yuzu.yuzu_emu.utils.DirectoryInitialization

object NextendoCountry {
    private const val TITLE_ID = "0100152000022000"
    private const val MOD_NAME = "DEN Country Flag"
    private const val MANUAL_MOD_PREFIX = "Nextendo Country "

    /** Removes the old flag mods (former DEN menu and manually installed ones). */
    fun removeLegacyMods() {
        val base = DirectoryInitialization.userDirectory ?: return
        val dir = File(base + "/load/" + TITLE_ID)
        try {
            dir.listFiles()
                ?.filter {
                    it.isDirectory && (it.name == MOD_NAME || it.name.startsWith(MANUAL_MOD_PREFIX))
                }
                ?.forEach { it.deleteRecursively() }
        } catch (e: Exception) {
            // Nothing to clean up, or not reachable: it will be tried again next time.
        }
    }
}
