package expo.modules.wakepoolalarm

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Date

object AlarmChrome {
  private const val CREAM = "#F2F0EC"
  private const val PAPER = "#1A1715"
  private const val DIM = "#57514B"
  private const val DAWN = "#C2410C"
  private const val BORDER = "#E4E1DB"

  fun styleWindow(window: Window) {
    val cream = Color.parseColor(CREAM)
    window.statusBarColor = cream
    window.navigationBarColor = cream
    if (Build.VERSION.SDK_INT >= 30) {
      window.decorView.windowInsetsController?.setSystemBarsAppearance(
        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
          WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
          WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
      )
    } else if (Build.VERSION.SDK_INT >= 23) {
      @Suppress("DEPRECATION")
      window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
    }
  }

  fun build(
    context: Context,
    subtitle: String,
    showSnooze: Boolean,
    onAwake: () -> Unit,
    onSnooze: () -> Unit,
  ): View {
    val root = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(Color.parseColor(CREAM))
      gravity = Gravity.CENTER_HORIZONTAL
    }
    applyInsets(root)

    root.addView(wordmark(context))
    root.addView(spacer(context))

    val clock = text(context, clockText(context), 64f, PAPER, Typeface.DEFAULT_BOLD).apply {
      letterSpacing = -0.04f
    }
    root.addView(clock)
    root.addView(
      text(context, subtitle, 17f, DIM, Typeface.create("sans-serif", Typeface.NORMAL)).apply {
        val gap = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        gap.topMargin = context.dp(8)
        layoutParams = gap
      },
    )

    root.addView(spacer(context))
    root.addView(button(context, "I'm awake", primary = true, onAwake))
    if (showSnooze) root.addView(button(context, "Snooze", primary = false, onSnooze))

    val ticker = object : Runnable {
      override fun run() {
        clock.text = clockText(context)
        clock.postDelayed(this, 1_000)
      }
    }
    clock.addOnAttachStateChangeListener(
      object : View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(v: View) {
          ticker.run()
        }

        override fun onViewDetachedFromWindow(v: View) {
          clock.removeCallbacks(ticker)
        }
      },
    )
    return root
  }

  private fun wordmark(context: Context): LinearLayout {
    return LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      val wake = text(context, "Snooze", 28f, PAPER, Typeface.create("sans-serif-medium", Typeface.BOLD))
      val pool = text(context, "Pool", 28f, DAWN, Typeface.create("sans-serif-medium", Typeface.BOLD))
      wake.letterSpacing = -0.03f
      pool.letterSpacing = -0.03f
      addView(wake)
      addView(pool)
    }
  }

  private fun spacer(context: Context): View {
    return View(context).apply {
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
    }
  }

  private fun text(context: Context, value: String, size: Float, color: String, face: Typeface): TextView {
    return TextView(context).apply {
      text = value
      textSize = size
      setTextColor(Color.parseColor(color))
      typeface = face
      gravity = Gravity.CENTER
    }
  }

  private fun button(context: Context, label: String, primary: Boolean, onClick: () -> Unit): TextView {
    val density = context.resources.displayMetrics.density
    fun fill() = GradientDrawable().apply {
      cornerRadius = 16f * density
      if (primary) {
        setColor(Color.parseColor(DAWN))
      } else {
        setColor(Color.WHITE)
        setStroke(density.toInt().coerceAtLeast(1), Color.parseColor(BORDER))
      }
    }
    val ripple = if (primary) Color.parseColor("#40FFFFFF") else Color.parseColor("#14000000")
    return TextView(context).apply {
      text = label
      gravity = Gravity.CENTER
      textSize = 16f
      setTextColor(if (primary) Color.WHITE else Color.parseColor(PAPER))
      typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
      includeFontPadding = false
      background = RippleDrawable(ColorStateList.valueOf(ripple), fill(), fill())
      isClickable = true
      isFocusable = true
      contentDescription = label
      minHeight = context.dp(54)
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(54)).apply {
        topMargin = context.dp(if (primary) 0 else 10)
      }
      setOnClickListener { onClick() }
    }
  }

  private fun clockText(context: Context): String {
    return android.text.format.DateFormat.getTimeFormat(context).format(Date())
  }

  private fun applyInsets(root: View) {
    val horizontal = root.context.dp(24)
    val top = root.context.dp(12)
    val bottom = root.context.dp(16)
    root.setPadding(horizontal, top, horizontal, bottom)
    root.setOnApplyWindowInsetsListener { view, insets ->
      val bars = systemBars(insets)
      view.setPadding(horizontal + bars[0], top + bars[1], horizontal + bars[2], bottom + bars[3])
      insets
    }
    root.requestApplyInsets()
  }

  private fun systemBars(insets: WindowInsets): IntArray {
    if (Build.VERSION.SDK_INT >= 30) {
      val bars = insets.getInsets(WindowInsets.Type.systemBars())
      return intArrayOf(bars.left, bars.top, bars.right, bars.bottom)
    }
    @Suppress("DEPRECATION")
    return intArrayOf(
      insets.systemWindowInsetLeft,
      insets.systemWindowInsetTop,
      insets.systemWindowInsetRight,
      insets.systemWindowInsetBottom,
    )
  }

  private fun Context.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
