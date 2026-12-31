package app.homeremote

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.homeremote.cast.CastDevice
import app.homeremote.cast.CastState
import app.homeremote.cast.Media
import app.homeremote.lights.Hs
import app.homeremote.lights.Light
import app.homeremote.lights.LightChange
import app.homeremote.mesh.Nearby
import app.homeremote.ui.HomeScreen
import app.homeremote.ui.HomeTheme
import app.homeremote.ui.asLink
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Draws the screens into build/screens, and checks that the controls ask for the right things. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-420dpi")
class ScreenTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val asked = ArrayList<String>()

    private val actions = object : HomeActions {
        override fun setVolume(id: String, level: Float) { asked += "volume $id $level" }
        override fun setMuted(id: String, muted: Boolean) { asked += "mute $id $muted" }
        override fun playPause(id: String) { asked += "playPause $id" }
        override fun next(id: String) { asked += "next $id" }
        override fun previous(id: String) { asked += "previous $id" }
        override fun seek(id: String, seconds: Double) { asked += "seek $id" }
        override fun stop(id: String) { asked += "stop $id" }
        override fun load(id: String, url: String) { asked += "load $id $url" }
        override fun change(light: Light, change: LightChange) { asked += "${light.id} $change" }
        override fun allLights(on: Boolean) { asked += "all $on" }
        override fun rename(id: String, name: String) { asked += "rename $id $name" }
        override fun pairHue(host: String) { asked += "pair $host" }
        override fun connectGoogle() { asked += "google" }
        override fun findGe() { asked += "findGe" }
        override fun pairGe() { asked += "pairGe" }
        override fun sendGeCode(email: String) { asked += "code $email" }
        override fun signInGe(email: String, password: String, code: String) { asked += "signIn" }
        override fun messageShown() = Unit
        override val lastLink = ""
    }

    private fun speaker(id: String, name: String, model: String, state: CastState) =
        Speaker(CastDevice(id, name, model, "192.168.1.2$id", 8009), name, state)

    private val home = HomeState(
        lights = listOf(
            Light("a", "WiZ", "Bedroom lamp", "192.168.1.31", true, 60, null, 2200..6500, Hs(275, 85), true),
            Light("b", "WiZ", "Desk", "192.168.1.32", false, 40, 2700, 2200..6500, null, true),
            Light("c", "WiZ", "Living room", "192.168.1.33", true, 85, 2700, 2200..6500, null, true),
        ),
        speakers = listOf(
            speaker("1", "Bedroom speaker", "Google Home Mini", CastState(true, 0.3f)),
            speaker("2", "Kitchen speaker", "Nest Audio", CastState(true, 0.45f, app = "Spotify", sessionId = "s", transportId = "t",
                media = Media(1, "PAUSED", "A song with quite a long title", "The Band", null, 215.0, 74.0, 0, 195))),
            speaker("3", "Living room TV", "Chromecast", CastState(true, 1f, app = "YouTube", statusText = "YouTube")),
            speaker("4", "Office speaker", "Google Home Mini", CastState()),
        ),
        found = listOf(Found("_hue._tcp", "Hue Bridge - 1A2B3C", "192.168.1.9", 443, mapOf("md" to "BSB002"))),
        searched = true,
    )

    private fun show(state: HomeState) = compose.setContent { HomeTheme { HomeScreen(state, actions) } }

    private fun shoot(name: String) {
        compose.waitForIdle()
        val file = File("build/screens/$name.png").apply { parentFile!!.mkdirs() }
        val bitmap = compose.runOnUiThread {
            val view = compose.activity.window.decorView
            Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
        }
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun lights() {
        show(home)
        shoot("home")
        compose.onNodeWithText("Bedroom lamp").performClick()
        shoot("light-open")
        compose.onNodeWithContentDescription("Blue").performClick()
        compose.onNodeWithContentDescription("Desk").performClick()
        compose.onNodeWithContentDescription("Living room brightness").performSemanticsAction(SemanticsActions.SetProgress) { it(20f) }
        compose.onNodeWithText("All off").performClick()
        assertEquals("a ${LightChange(color = Hs(225, 95))}", asked[0])
        assertEquals("b ${LightChange(on = true)}", asked[1])
        assertEquals("c ${LightChange(brightness = 20)}", asked[2])
        assertEquals("all false", asked.last())
    }

    @Test fun speakers() {
        show(home.copy(lights = emptyList()))
        compose.onNodeWithText("Kitchen speaker").performClick()
        shoot("speaker-open")
        compose.onNodeWithContentDescription("Play Kitchen speaker").performClick()
        compose.onNodeWithContentDescription("Next").performClick()
        compose.onNodeWithContentDescription("Mute Kitchen speaker").performClick()
        compose.onNodeWithText("Stop Spotify").performClick()
        assertEquals(listOf("playPause 2", "next 2", "mute 2 true", "stop 2"), asked)
    }

    // The dialogs aren't opened here: any text field in a dialog keeps Robolectric from ever going idle.
    @Test fun links() {
        assertEquals("https://radio.example/a.mp3", asLink(" radio.example/a.mp3 "))
        assertEquals("http://radio.example/a.mp3", asLink("http://radio.example/a.mp3"))
    }

    @Test fun nothingFound() {
        show(HomeState(searched = true))
        shoot("empty")
        compose.onNodeWithText("Connect Google Home").performClick()
        assertEquals(listOf("google"), asked)
        compose.onNodeWithContentDescription("What's on your network").performClick()
        compose.onNodeWithText("On your network").assertExists()
    }

    @Test fun geBulbs() {
        show(HomeState(searched = true, ge = GeState(nearby = listOf(Nearby("telink_mesh1", -50, true), Nearby("a1b2c3", -60, true), Nearby("Watch", -70, false)))))
        compose.onNodeWithContentDescription("What's on your network").performClick()
        compose.onNodeWithText("Control GE bulbs over Bluetooth instead").performClick()
        shoot("ge")
        compose.onNodeWithText("Pair with this app").performClick()
        assertEquals(listOf("pairGe"), asked)
    }

    @Test fun bridge() {
        show(home.copy(lights = emptyList(), unpaired = setOf("192.168.1.9")))
        compose.onNodeWithText("Pair").performClick()
        assertEquals(listOf("pair 192.168.1.9"), asked)
        compose.onNodeWithContentDescription("What's on your network").performClick()
        shoot("network")
    }
}
