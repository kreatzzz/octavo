package io.github.kreatzzz.octavo.reader

import android.content.Context
import android.view.View
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import io.github.kreatzzz.octavo.OpenDoc
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text

@OptIn(UnstableApi::class)
class MediaReader(context: Context, doc: OpenDoc) : Reader(doc) {
    private val player = ExoPlayer.Builder(context)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(if (doc.kind == "video") C.AUDIO_CONTENT_TYPE_MOVIE else C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
        .setHandleAudioBecomingNoisy(true)
        .build()

    init {
        ready = true
        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_READY && title == null) title = player.mediaMetadata.title?.toString()
            }

            override fun onPlayerError(error: PlaybackException) {
                failure = Failure.Unsupported to "This phone can't play this file."
            }
        })
        player.setMediaItem(MediaItem.fromUri(doc.uri))
        player.prepare()
        player.playWhenReady = true
    }

    override fun close() = player.release()

    @Composable
    override fun Content(padding: PaddingValues) {
        LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { if (doc.kind == "video") player.pause() }
        val audio = doc.kind == "audio"
        val colors = MaterialTheme.colorScheme
        Box(Modifier.fillMaxSize().background(if (audio) colors.surface else Color.Black), Alignment.Center) {
            AndroidView(
                { context ->
                    PlayerView(context).apply {
                        player = this@MediaReader.player
                        setShowNextButton(false)
                        setShowPreviousButton(false)
                        setShowSubtitleButton(true)
                        controllerAutoShow = true
                        if (audio) {
                            controllerShowTimeoutMs = 0
                            controllerHideOnTouch = false
                        }
                        setShutterBackgroundColor(android.graphics.Color.TRANSPARENT)
                        setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { controls = audio || it == View.VISIBLE })
                    }
                },
                Modifier.fillMaxSize().padding(bottom = padding.calculateBottomPadding()),
            )
            if (audio) Text(title ?: doc.name, Modifier.align(Alignment.TopCenter).padding(padding).padding(32.dp), style = MaterialTheme.typography.headlineMedium, textAlign = TextAlign.Center)
        }
        DisposableEffect(Unit) { onDispose { player.pause() } }
    }
}
