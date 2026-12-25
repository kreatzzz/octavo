package io.github.kreatzzz.octavo.reader

import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.content.Context
import android.view.View
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledIconToggleButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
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
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.PlaceholderDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import io.github.kreatzzz.octavo.OpenDoc
import io.github.kreatzzz.octavo.R
import io.github.kreatzzz.octavo.ui.LocalScene
import io.github.kreatzzz.octavo.ui.Tool
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** Plays files on this phone only. A film that names an address on the internet gets nothing. */
@OptIn(UnstableApi::class)
internal fun localPlayer(context: Context) =
    ExoPlayer.Builder(context, DefaultMediaSourceFactory(DefaultDataSource.Factory(context) { PlaceholderDataSource.INSTANCE }))

@OptIn(UnstableApi::class)
class MediaReader(private val context: Context, doc: OpenDoc) : Reader(doc) {
    private val audio = doc.kind == "audio"
    private var playing by mutableStateOf(false)
    private var length by mutableLongStateOf(0)
    private var artist by mutableStateOf<String?>(null)
    private val player = localPlayer(context)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(if (audio) C.AUDIO_CONTENT_TYPE_MUSIC else C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
        .setHandleAudioBecomingNoisy(true)
        .setSeekBackIncrementMs(10_000).setSeekForwardIncrementMs(10_000)
        .build()

    init {
        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                if (state != Player.STATE_READY) return
                ready = true
                length = player.duration.coerceAtLeast(0)
                title = title ?: player.mediaMetadata.title?.toString()
                artist = player.mediaMetadata.artist?.toString()
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) { playing = isPlaying }

            override fun onPlayerError(error: PlaybackException) {
                failure = Failure.Unsupported to if (error.errorCode in 2000..2999) "This file can't be found any more. It may have been moved or deleted." else "This phone can't play this file."
            }
        })
        player.setMediaItem(MediaItem.fromUri(doc.uri))
        player.prepare()
        player.playWhenReady = true
    }

    /** A frame from a tenth of the way in. The first one is often black. */
    override suspend fun cover(width: Int): Bitmap? = if (audio) null else withContext(Dispatchers.IO) {
        val film = MediaMetadataRetriever()
        try {
            film.setDataSource(context, doc.uri)
            film.getScaledFrameAtTime(length * 100, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, width * 2, width * 2)
        } catch (_: Exception) { null } finally { film.release() }
    }

    override fun rest() = player.pause()

    override fun close() = player.release()

    @Composable
    override fun Content(padding: PaddingValues) {
        LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { if (!audio) player.pause() }
        if (audio) Sound(padding) else Film(padding)
        DisposableEffect(Unit) { onDispose { player.playWhenReady = false } }
    }

    @Composable
    private fun Film(padding: PaddingValues) = Box(Modifier.fillMaxSize().background(Color.Black)) {
        val moving = LocalScene.current?.moving == true
        AndroidView(
            { context ->
                PlayerView(context).apply {
                    player = this@MediaReader.player
                    setShowNextButton(false)
                    setShowPreviousButton(false)
                    setShowSubtitleButton(true)
                    keepScreenOn = true
                    setShutterBackgroundColor(android.graphics.Color.BLACK)
                    setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { controls = it == View.VISIBLE })
                }
            },
            Modifier.fillMaxSize().padding(bottom = padding.calculateBottomPadding()),
            // The film has a surface of its own that can't shrink or grow with the screen around it.
            update = { it.visibility = if (moving) View.INVISIBLE else View.VISIBLE },
        )
    }

    /** Sound has nothing to look at, so the name and the time are the page. */
    @kotlin.OptIn(ExperimentalMaterial3ExpressiveApi::class)
    @Composable
    private fun Sound(padding: PaddingValues) {
        val colors = MaterialTheme.colorScheme
        var now by remember { mutableLongStateOf(player.currentPosition) }
        var held by remember { mutableFloatStateOf(-1f) }
        LaunchedEffect(playing) {
            while (true) {
                now = player.currentPosition
                place = Place(clock(now), if (length > 0) now.toFloat() / length else 0f)
                if (!playing) break
                delay(250)
            }
        }
        Box(Modifier.fillMaxSize().background(colors.surface).padding(padding).padding(horizontal = 24.dp), Alignment.Center) {
            Column(Modifier.widthIn(max = 560.dp).fillMaxWidth(), Arrangement.spacedBy(28.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(title ?: doc.name, style = MaterialTheme.typography.displaySmall)
                    artist?.let { Text(it, color = colors.onSurfaceVariant, style = MaterialTheme.typography.titleLarge) }
                }
                Column {
                    val fraction = if (held >= 0) held else if (length > 0) (now.toFloat() / length).coerceIn(0f, 1f) else 0f
                    Slider(
                        fraction, { held = it }, Modifier.semantics { contentDescription = "Position"; stateDescription = "${clock((fraction * length).toLong())} of ${clock(length)}" },
                        onValueChangeFinished = { player.seekTo((held * length).toLong()); now = (held * length).toLong(); held = -1f },
                    )
                    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                        val time = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum")
                        Text(clock((fraction * length).toLong()), color = colors.onSurfaceVariant, style = time)
                        Text(clock(length), color = colors.onSurfaceVariant, style = time)
                    }
                }
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(20.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
                    Tool(R.drawable.replay_10, "Back 10 seconds") { player.seekBack(); now = player.currentPosition }
                    FilledIconToggleButton(
                        playing, { if (playing) player.pause() else { if (player.playbackState == Player.STATE_ENDED) player.seekTo(0); player.play() } },
                        shapes = IconButtonDefaults.toggleableShapes(), modifier = Modifier.size(IconButtonDefaults.largeContainerSize()),
                    ) { Icon(painterResource(if (playing) R.drawable.pause else R.drawable.play_arrow), if (playing) "Pause" else "Play", Modifier.size(IconButtonDefaults.largeIconSize)) }
                    Tool(R.drawable.forward_10, "Forward 10 seconds") { player.seekForward(); now = player.currentPosition }
                }
            }
        }
    }

    private fun clock(ms: Long): String = android.text.format.DateUtils.formatElapsedTime(ms / 1000)
}
