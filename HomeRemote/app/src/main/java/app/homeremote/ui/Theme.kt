package app.homeremote.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// Dark slate, with warm lamp light for lights and a cool blue for sound.
val Lamp = Color(0xFFFFC46B)
val Sound = Color(0xFF8AB8FF)

private val colors = darkColorScheme(
    primary = Sound,
    onPrimary = Color(0xFF0B1D36),
    background = Color(0xFF14171C),
    onBackground = Color(0xFFECEEF2),
    surface = Color(0xFF14171C),
    onSurface = Color(0xFFECEEF2),
    onSurfaceVariant = Color(0xFFA3ABB8),
    surfaceContainer = Color(0xFF1E2229),
    surfaceContainerHigh = Color(0xFF262B34),
    surfaceContainerHighest = Color(0xFF343A45),
    surfaceVariant = Color(0xFF343A45),
    outline = Color(0xFF5B6371),
    outlineVariant = Color(0xFF343A45),
)

@Composable
fun HomeTheme(content: @Composable () -> Unit) = MaterialTheme(colorScheme = colors, content = content)
