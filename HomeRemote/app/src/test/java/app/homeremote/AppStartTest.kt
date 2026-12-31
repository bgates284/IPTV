package app.homeremote

import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The real app, started on a "phone" with no Wi-Fi, Bluetooth or Google Play services: it must still open. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class AppStartTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun opens() {
        compose.mainClock.autoAdvance = false // the search spinner never rests
        compose.onNodeWithText("Speakers & TVs").assertExists()
        compose.activityRule.scenario.recreate()
        compose.mainClock.advanceTimeBy(100)
        compose.onNodeWithText("Speakers & TVs").assertExists()
    }
}
