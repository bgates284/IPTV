package app.homeremote.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.homeremote.Found
import app.homeremote.HomeActions
import app.homeremote.HomeState
import app.homeremote.SERVICES

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(state: HomeState, actions: HomeActions) {
    var showNetwork by rememberSaveable { mutableStateOf(false) }
    var showGe by rememberSaveable { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(state.message) {
        state.message?.let {
            snackbar.showSnackbar(it)
            actions.messageShown()
        }
    }
    val back = { if (showGe) showGe = false else showNetwork = false }
    BackHandler(showNetwork || showGe, back)

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(if (showGe) "GE bulbs" else if (showNetwork) "On your network" else "Home", fontWeight = FontWeight.SemiBold) },
                navigationIcon = {
                    if (showNetwork || showGe) IconButton(back) {
                        Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back")
                    }
                },
                actions = {
                    if (!showNetwork && !showGe) IconButton({ showNetwork = true }) {
                        Icon(Icons.Rounded.Search, "What's on your network")
                    }
                },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        when {
            showGe -> GeSetup(state.ge, actions, padding)
            showNetwork -> Network(state, padding) { showGe = true }
            else -> Devices(state, actions, padding) { showNetwork = true }
        }
    }
}

@Composable
private fun Devices(state: HomeState, actions: HomeActions, padding: PaddingValues, onNetwork: () -> Unit) {
    var renaming by remember { mutableStateOf<Pair<String, String>?>(null) }
    var expanded by rememberSaveable { mutableStateOf<String?>(null) }
    fun toggle(id: String) { expanded = if (expanded == id) null else id }

    LazyColumn(
        Modifier.padding(padding),
        contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 24.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item("lights") {
            Heading("Lights") {
                if (state.lights.size > 1) {
                    TextButton({ actions.allLights(true) }) { Text("All on", color = Lamp) }
                    TextButton({ actions.allLights(false) }) { Text("All off", color = Lamp) }
                }
            }
        }
        items(state.unpaired.toList(), { "bridge-$it" }) { host ->
            Note("Philips Hue bridge found. Press the round button on top of it, then tap Pair within 30 seconds.") {
                Button({ actions.pairHue(host) }) { Text("Pair") }
            }
        }
        items(state.lights, { it.id }) { light ->
            LightCard(light, expanded == light.id, { toggle(light.id) }, actions) { renaming = light.id to light.name }
        }
        if (state.searched && state.google.connected != true) item("google") {
            Note(
                "Lights set up in Google Home, such as GE bulbs, can be added through Google. Choose your home when asked." +
                    state.google.problem?.let { "\n\nGoogle says: $it" }.orEmpty(),
            ) { Button(actions::connectGoogle) { Text("Connect Google Home") } }
        }
        if (state.lights.isEmpty() && state.unpaired.isEmpty()) {
            if (!state.searched) item("searching") { Searching("Looking for lights…") }
            else if (state.google.connected == true) item("no-lights") {
                Note(
                    "Connected to Google Home, but no lights have come through yet." +
                        state.google.problem?.let { "\n\nGoogle says: $it" }.orEmpty(),
                ) { TextButton(onNetwork) { Text("Show what was found") } }
            }
        }

        item("speakers") { Heading("Speakers & TVs") }
        items(state.speakers, { it.device.id }) { speaker ->
            val id = speaker.device.id
            SpeakerCard(speaker, expanded == id, { toggle(id) }, actions) { renaming = id to speaker.name }
        }
        if (state.speakers.isEmpty()) item("no-speakers") {
            if (!state.searched) Searching("Looking for speakers…")
            else Note("No speakers or Chromecasts found. Check that this phone is on the same Wi-Fi as they are, not a guest network or a VPN.")
        }
    }

    renaming?.let { (id, name) ->
        TextDialog("Rename", "Name", name, "Save", { renaming = null }) { actions.rename(id, it) }
    }
}

@Composable
private fun Heading(text: String, trailing: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        trailing()
    }
}

@Composable
private fun Searching(text: String) =
    Row(Modifier.padding(vertical = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        CircularProgressIndicator(Modifier.padding(4.dp), strokeWidth = 2.dp)
        Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }

@Composable
private fun Note(text: String, action: @Composable () -> Unit = {}) = HomeCard {
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
        Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant)
        action()
    }
}

@Composable
fun HomeCard(content: @Composable () -> Unit) = Card(
    Modifier.fillMaxWidth(),
    colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainer),
) { content() }

@Composable
fun TextDialog(title: String, label: String, initial: String, confirm: String, onClose: () -> Unit, onDone: (String) -> Unit) {
    var text by rememberSaveable { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(title) },
        text = { OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth(), label = { Text(label) }, singleLine = true) },
        confirmButton = { TextButton({ onDone(text); onClose() }, enabled = text.isNotBlank()) { Text(confirm) } },
        dismissButton = { TextButton(onClose) { Text("Cancel") } },
    )
}

/** Everything that announced itself: for working out what a light the app can't control is. */
@Composable
private fun Network(state: HomeState, padding: PaddingValues, onGe: () -> Unit) = LazyColumn(
    Modifier.padding(padding),
    contentPadding = PaddingValues(16.dp, 4.dp, 16.dp, 24.dp),
    verticalArrangement = Arrangement.spacedBy(10.dp),
) {
    item {
        Text(
            "Smart devices that have announced themselves, and lights that answered. Something missing may be on " +
                "Bluetooth, or only talk to its maker's cloud.",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    item { TextButton(onGe) { Text("Control GE bulbs over Bluetooth instead") } }
    items(state.google.devices) { d ->
        Entry(d.name, "Google Home", if (d.online) "online" else "offline", if (d.isLight) "light" else "not a light")
    }
    items(state.lights.filter { it.brand != "Google Home" }, { it.id }) { Entry(it.name, "${it.brand} light", it.host, null) }
    items(state.found.sortedBy { SERVICES.keys.indexOf(it.type) }, { it.type + it.name }) { f: Found ->
        Entry(f.details["fn"] ?: f.name, SERVICES[f.type] ?: f.type, f.host, f.details["md"])
    }
}

@Composable
private fun Entry(name: String, kind: String, host: String, model: String?) = HomeCard {
    SelectionContainer(Modifier.fillMaxWidth().padding(16.dp, 12.dp)) {
        Column {
            Text(name, style = MaterialTheme.typography.bodyLarge)
            Text(
                listOfNotNull(kind, model?.ifBlank { null }, host).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
