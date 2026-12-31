package app.homeremote.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import app.homeremote.GeState
import app.homeremote.HomeActions
import app.homeremote.mesh.GeBulbs

@Composable
fun GeSetup(state: GeState, actions: HomeActions, padding: PaddingValues) {
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { actions.findGe() }
    val idle = state.busy == null
    Column(
        Modifier.padding(padding).imePadding().verticalScroll(rememberScrollState()).padding(16.dp, 4.dp, 16.dp, 24.dp),
        Arrangement.spacedBy(10.dp),
    ) {
        Part("GE and C by GE bulbs are controlled over Bluetooth, so stay within a room or two of one of them. Switch them on, then look for them.") {
            Button({ ask.launch(GeBulbs.PERMISSIONS.toTypedArray()) }, enabled = idle) { Text("Look for bulbs") }
        }
        state.busy?.let {
            Row(Modifier.padding(4.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                CircularProgressIndicator(strokeWidth = 2.dp)
                Text(it)
            }
        }
        state.result?.let { Part(it) }
        val found = state.nearby ?: return@Column
        val new = found.count { it.isNew }
        val taken = found.filter { it.isBulb && !it.isNew }
        if (new > 0) Part("$new ${if (new == 1) "bulb is" else "bulbs are"} ready to pair.") {
            Button(actions::pairGe, enabled = idle) { Text("Pair with this app") }
        }
        if (taken.isNotEmpty()) Part(
            "${taken.size} ${if (taken.size == 1) "bulb is" else "bulbs are"} already paired with something else: " +
                taken.map { it.name.ifEmpty { "no name" } }.distinct().joinToString() + ". Use one of the two ways below.",
        )
        if (new == 0 && taken.isEmpty()) Part(
            "No GE bulbs heard. Other Bluetooth devices nearby: " +
                (found.map { it.name }.filter { it.isNotEmpty() }.distinct().take(20).joinToString().ifEmpty { "none with a name" }) + ".",
        )
        SignIn(state, actions, idle)
        Part(
            "Without a GE account: reset the bulbs, then look for them again. This removes them from Google Home, so \"Hey Google\" " +
                "stops working for them.\n\nTo reset a bulb, leave it off for 5 seconds. Then switch it on for 8 seconds and off for 2, five times over, and on again. " +
                "It blinks three times when it has worked. Older bulbs may need a different rhythm; Google Home's help pages list it.",
            "Reset and pair",
        )
    }
}

@Composable
private fun SignIn(state: GeState, actions: HomeActions, idle: Boolean) {
    var email by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    Part(
        "If you set the bulbs up in the C by GE or Cync app, sign in once to fetch their keys. Google Home keeps working. " +
            "Your password goes only to GE and isn't saved.",
        "Sign in to GE",
    ) {
        Field("Email", email, KeyboardType.Email) { email = it }
        Button({ actions.sendGeCode(email.trim()) }, enabled = idle && "@" in email) {
            Text(if (state.codeSent) "Send another code" else "Email me a code")
        }
        if (state.codeSent) {
            Field("Code from the email", code, KeyboardType.Number) { code = it }
            Field("GE password", password, KeyboardType.Password) { password = it }
            Button({ actions.signInGe(email.trim(), password, code.trim()) }, enabled = idle && code.isNotBlank() && password.isNotEmpty()) {
                Text("Sign in")
            }
        }
    }
}

@Composable
private fun Field(label: String, value: String, type: KeyboardType, onChange: (String) -> Unit) = OutlinedTextField(
    value, onChange, Modifier.fillMaxWidth(), label = { Text(label) }, singleLine = true,
    keyboardOptions = KeyboardOptions(keyboardType = type),
    visualTransformation = if (type == KeyboardType.Password) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
)

@Composable
private fun Part(text: String, title: String? = null, content: @Composable () -> Unit = {}) = HomeCard {
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp)) {
        title?.let { Text(it, style = MaterialTheme.typography.titleMedium) }
        Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant)
        content()
    }
}
