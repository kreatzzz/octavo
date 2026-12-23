package io.github.kreatzzz.octavo

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

private fun flex(size: Float, weight: Int) = FontFamily(
    Font(R.font.google_sans_flex, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(weight), FontVariation.Setting("opsz", size))),
)

/** Regular weight for nearly everything. Size and colour carry the hierarchy, not boldness. */
private fun style(size: Int, line: Float, weight: Int = 400, tracking: Float = 0f) =
    TextStyle(fontFamily = flex(size.toFloat().coerceIn(1f, 144f), weight), fontWeight = FontWeight(weight), fontSize = size.sp, lineHeight = line.em, letterSpacing = tracking.em)

private val type = Typography(
    displayLarge = style(57, 1.1f, tracking = -0.025f),
    displayMedium = style(45, 1.1f, tracking = -0.02f),
    displaySmall = style(36, 1.15f, tracking = -0.015f),
    headlineLarge = style(32, 1.2f, tracking = -0.01f),
    headlineMedium = style(28, 1.2f, tracking = -0.01f),
    headlineSmall = style(24, 1.25f),
    titleLarge = style(22, 1.25f),
    titleMedium = style(17, 1.35f, 500),
    titleSmall = style(14, 1.4f, 500),
    bodyLarge = style(17, 1.4f),
    bodyMedium = style(14, 1.4f),
    bodySmall = style(12, 1.35f),
    labelLarge = style(15, 1.3f, 500),
    labelMedium = style(12, 1.3f, 500),
    labelSmall = style(11, 1.3f, 500),
)

/** Octavo's own blue, for phones without wallpaper colours or people who turned them off. */
private val light = lightColorScheme(
    primary = Color(0xFF0060CC), onPrimary = Color.White, primaryContainer = Color(0xFFD6E5FF), onPrimaryContainer = Color(0xFF002A5E),
    secondary = Color(0xFF555F71), secondaryContainer = Color(0xFFDDE4F2), onSecondaryContainer = Color(0xFF19202C),
    tertiary = Color(0xFF6B5778), tertiaryContainer = Color(0xFFF1DBFF), onTertiaryContainer = Color(0xFF251432),
    background = Color.White, onBackground = Color(0xFF1D1D1F), surface = Color.White, onSurface = Color(0xFF1D1D1F),
    surfaceVariant = Color(0xFFE8E8ED), onSurfaceVariant = Color(0xFF5C5C62), outline = Color(0xFF8E8E93), outlineVariant = Color(0xFFD1D1D6),
    surfaceDim = Color(0xFFDDDDE2), surfaceContainerLowest = Color.White, surfaceContainerLow = Color(0xFFF7F7FA), surfaceContainer = Color(0xFFF1F1F5),
    surfaceContainerHigh = Color(0xFFECECF1), surfaceContainerHighest = Color(0xFFE5E5EA), error = Color(0xFFD70015),
)
private val dark = darkColorScheme(
    primary = Color(0xFF7DB4FF), onPrimary = Color(0xFF00315F), primaryContainer = Color(0xFF00478A), onPrimaryContainer = Color(0xFFD6E5FF),
    secondary = Color(0xFFBCC6DA), secondaryContainer = Color(0xFF3B4555), onSecondaryContainer = Color(0xFFDDE4F2),
    tertiary = Color(0xFFD8BDE6), tertiaryContainer = Color(0xFF52405F), onTertiaryContainer = Color(0xFFF1DBFF),
    background = Color.Black, onBackground = Color(0xFFF5F5F7), surface = Color.Black, onSurface = Color(0xFFF5F5F7),
    surfaceVariant = Color(0xFF3A3A3C), onSurfaceVariant = Color(0xFFB4B4BA), outline = Color(0xFF8E8E93), outlineVariant = Color(0xFF3A3A3C),
    surfaceDim = Color(0xFF111113), surfaceContainerLowest = Color.Black, surfaceContainerLow = Color(0xFF141416), surfaceContainer = Color(0xFF1C1C1E),
    surfaceContainerHigh = Color(0xFF242427), surfaceContainerHighest = Color(0xFF2C2C2E), error = Color(0xFFFF6961),
)

/** The grey behind sheets of paper, a step darker than any panel. */
val ColorScheme.canvas get() = surfaceContainerHighest

@Composable
fun OctavoTheme(settings: Settings, content: @Composable () -> Unit) {
    val isDark = isDark(settings)
    val context = LocalContext.current
    val colors = when {
        settings.wallpaperColors && Build.VERSION.SDK_INT >= 31 -> if (isDark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        isDark -> dark
        else -> light
    }
    MaterialExpressiveTheme(colorScheme = colors, motionScheme = MotionScheme.expressive(), typography = type, content = content)
}

@Composable
fun isDark(settings: Settings) = when (settings.appearance) {
    "dark" -> true
    "light" -> false
    else -> isSystemInDarkTheme()
}
