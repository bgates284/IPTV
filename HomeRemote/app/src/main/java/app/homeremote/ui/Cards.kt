package app.homeremote.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.VolumeOff
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.Forward10
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Replay10
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.Speaker
import androidx.compose.material.icons.rounded.SpeakerGroup
import androidx.compose.material.icons.rounded.Tv
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.homeremote.HomeActions
import app.homeremote.Speaker
import app.homeremote.cast.Media
import app.homeremote.lights.Hs
import app.homeremote.lights.Light
import app.homeremote.lights.LightChange
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

private val swatches = listOf(
    "Red" to Hs(0, 100), "Orange" to Hs(28, 100), "Yellow" to Hs(52, 90), "Green" to Hs(120, 90),
    "Teal" to Hs(175, 90), "Blue" to Hs(225, 95), "Purple" to Hs(275, 85), "Pink" to Hs(325, 70),
)

private fun Hs.toColor() = Color.hsv(hue % 360f, saturation / 100f, 1f)

@Composable
fun LightCard(light: Light, expanded: Boolean, onToggle: () -> Unit, actions: HomeActions, onRename: () -> Unit) = HomeCard {
    val tint = light.color?.toColor() ?: Lamp
    Column(Modifier.alpha(if (light.reachable) 1f else 0.5f)) {
        Row(
            Modifier.fillMaxWidth().clickable(onClickLabel = if (expanded) "Less" else "More", onClick = onToggle).padding(16.dp, 12.dp),
            Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
        ) {
            Badge(Icons.Rounded.Lightbulb, if (light.on && light.reachable) tint else null)
            Title(
                light.name,
                when {
                    !light.reachable -> if (light.brand == "GE") "Not in Bluetooth range, or switched off" else "Not answering. Is it switched off at the wall?"
                    !light.on -> "Off"
                    light.brightness != null -> "${light.brightness}%"
                    else -> "On"
                },
                Modifier.weight(1f),
            )
            Switch(
                light.on && light.reachable, { actions.change(light, LightChange(on = it)) },
                Modifier.semantics { contentDescription = light.name },
                enabled = light.reachable,
                colors = SwitchDefaults.colors(checkedTrackColor = Lamp, checkedThumbColor = Color(0xFF3A2A0C)),
            )
        }
        if (light.reachable && light.on && light.brightness != null) {
            LiveSlider(
                "${light.name} brightness", light.brightness.toFloat(), 1f..100f, tint, Modifier.padding(16.dp, 0.dp, 16.dp, 8.dp),
            ) { actions.change(light, LightChange(brightness = it.roundToInt())) }
        }
        AnimatedVisibility(expanded) {
            Column(Modifier.padding(16.dp, 0.dp, 16.dp, 8.dp)) {
                if (light.reachable && light.kelvins != null) {
                    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                        Caption("Warm")
                        Caption("Cool")
                    }
                    val range = light.kelvins.first.toFloat()..light.kelvins.last.toFloat()
                    LiveSlider("${light.name} warmth", (light.kelvin ?: 2700).toFloat().coerceIn(range), range, Color.White) {
                        actions.change(light, LightChange(kelvin = (it / 100).roundToInt() * 100))
                    }
                }
                if (light.reachable && light.canColor) Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                    for ((name, hs) in swatches) Box(
                        Modifier.weight(1f).clip(CircleShape)
                            .clickable(onClickLabel = name) { actions.change(light, LightChange(color = hs)) }
                            .semantics { contentDescription = name }.padding(vertical = 10.dp),
                        Alignment.Center,
                    ) { Box(Modifier.size(28.dp).clip(CircleShape).background(hs.toColor())) }
                }
                Footer(if (light.brand == "GE") "GE · Bluetooth" else listOf(light.brand, light.host).filter { it.isNotEmpty() }.joinToString(" · "), onRename)
            }
        }
    }
}

@Composable
fun SpeakerCard(speaker: Speaker, expanded: Boolean, onToggle: () -> Unit, actions: HomeActions, onRename: () -> Unit) = HomeCard {
    val state = speaker.state
    val media = state.media
    val id = speaker.device.id
    var linking by remember { mutableStateOf(false) }
    Column(Modifier.alpha(if (state.online) 1f else 0.5f)) {
        Row(
            Modifier.fillMaxWidth().clickable(onClickLabel = if (expanded) "Less" else "More", onClick = onToggle).padding(16.dp, 12.dp),
            Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
        ) {
            Box {
                Badge(
                    when {
                        speaker.device.isGroup -> Icons.Rounded.SpeakerGroup
                        speaker.device.hasScreen -> Icons.Rounded.Tv
                        else -> Icons.Rounded.Speaker
                    },
                    if (state.app != null) Sound else null,
                )
                if (media?.image != null) AsyncImage(
                    media.image, null, Modifier.size(48.dp).clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.Crop,
                )
            }
            Title(
                speaker.name,
                when {
                    !state.online -> "Offline"
                    media?.title != null -> listOfNotNull(media.title, media.subtitle).joinToString(" · ")
                    state.app != null -> state.statusText ?: state.app
                    else -> "Nothing playing"
                },
                Modifier.weight(1f),
            )
            if (media != null && (media.canPause || !media.playing)) FilledIconButton({ actions.playPause(id) }) {
                if (media.playing) Icon(Icons.Rounded.Pause, "Pause ${speaker.name}")
                else Icon(Icons.Rounded.PlayArrow, "Play ${speaker.name}")
            }
        }
        if (state.online && !state.volumeFixed) Row(
            Modifier.padding(8.dp, 0.dp, 16.dp, 8.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically,
        ) {
            IconButton({ actions.setMuted(id, !state.muted) }) {
                if (state.muted) Icon(Icons.AutoMirrored.Rounded.VolumeOff, "Unmute ${speaker.name}", tint = MaterialTheme.colorScheme.onSurface)
                else Icon(Icons.AutoMirrored.Rounded.VolumeUp, "Mute ${speaker.name}", tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            LiveSlider(
                "${speaker.name} volume", state.volume, 0f..1f,
                if (state.muted) MaterialTheme.colorScheme.outline else Sound, Modifier.weight(1f),
            ) { actions.setVolume(id, it) }
        }
        AnimatedVisibility(expanded) {
            Column(Modifier.padding(16.dp, 0.dp, 16.dp, 8.dp)) {
                if (media != null) Transport(media, id, actions)
                if (state.online) Row {
                    if (state.app != null) TextButton({ actions.stop(id) }) { Text("Stop ${state.app}") }
                    TextButton({ linking = true }) { Text("Play a link") }
                }
                Footer(listOf(speaker.device.model, speaker.device.host).filter { it.isNotBlank() }.joinToString(" · "), onRename)
            }
        }
    }
    if (linking) TextDialog("Play on ${speaker.name}", "Address of a stream, song or video", actions.lastLink, "Play", { linking = false }) {
        actions.load(id, asLink(it))
    }
}

@Composable
private fun Transport(media: Media, id: String, actions: HomeActions) {
    var position by remember(media) { mutableDoubleStateOf(media.positionNow()) }
    LaunchedEffect(media) {
        while (media.state == "PLAYING") {
            position = media.positionNow()
            delay(500)
        }
    }
    val duration = media.duration
    if (duration != null) {
        if (media.canSeek) LiveSlider(
            "Position", position.toFloat(), 0f..duration.toFloat(), Sound, live = false,
        ) { actions.seek(id, it.toDouble()) }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            Caption(clock(position))
            Caption(clock(duration))
        }
    }
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceEvenly) {
        IconButton({ actions.previous(id) }, enabled = media.canPrevious) { Icon(Icons.Rounded.SkipPrevious, "Previous") }
        IconButton({ actions.seek(id, media.positionNow() - 10) }, enabled = media.canSeek) { Icon(Icons.Rounded.Replay10, "Back 10 seconds") }
        IconButton({ actions.seek(id, media.positionNow() + 10) }, enabled = media.canSeek) { Icon(Icons.Rounded.Forward10, "Forward 10 seconds") }
        IconButton({ actions.next(id) }, enabled = media.canNext) { Icon(Icons.Rounded.SkipNext, "Next") }
    }
}

fun asLink(text: String) = text.trim().let { if ("://" in it) it else "https://$it" }

fun clock(seconds: Double): String {
    val s = seconds.toInt()
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

/**
 * A slider that stays where the finger puts it: while dragging, and for a moment after, the device's own
 * (older) value is ignored. [live] sends values during the drag, otherwise only the last one.
 */
@Composable
private fun LiveSlider(
    label: String, value: Float, range: ClosedFloatingPointRange<Float>, color: Color,
    modifier: Modifier = Modifier, live: Boolean = true, onChange: (Float) -> Unit,
) {
    var held by remember { mutableStateOf<Float?>(null) }
    var released by remember { mutableStateOf(0) }
    LaunchedEffect(released) {
        if (released > 0) {
            delay(1500)
            held = null
        }
    }
    Slider(
        value = held ?: value,
        onValueChange = {
            held = it
            released = 0
            if (live) onChange(it)
        },
        onValueChangeFinished = {
            held?.let(onChange)
            released++
        },
        valueRange = range,
        modifier = modifier.semantics { contentDescription = label },
        colors = SliderDefaults.colors(thumbColor = color, activeTrackColor = color, inactiveTrackColor = MaterialTheme.colorScheme.surfaceContainerHighest),
    )
}

@Composable
private fun Badge(icon: ImageVector, lit: Color?) = Box(
    Modifier.size(48.dp).clip(RoundedCornerShape(12.dp))
        .background(lit?.copy(alpha = 0.18f) ?: MaterialTheme.colorScheme.surfaceContainerHigh),
    Alignment.Center,
) { Icon(icon, null, tint = lit ?: LocalContentColor.current.copy(alpha = 0.6f)) }

@Composable
private fun Title(name: String, detail: String, modifier: Modifier) = Column(modifier) {
    Text(name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Text(
        detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        maxLines = 2, overflow = TextOverflow.Ellipsis,
    )
}

@Composable
private fun Caption(text: String) =
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
private fun Footer(text: String, onRename: () -> Unit) = Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Box(Modifier.weight(1f)) { Caption(text) }
    Spacer(Modifier.width(8.dp))
    TextButton(onRename) { Text("Rename") }
}
