package garden.crux.home

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout

/** Keep the forest and app controls stationary. Only the visible page
 * participates in a transition, never a screenshot or a second route stack. */
internal class RouteMotion(private val stage: FrameLayout) {
    private companion object {
        const val DURATION = 260L
        const val LIFT_DP = 9
    }

    private var animation: ValueAnimator? = null
    private var current: PageRoute? = null

    // Dialogs and households have their own lifecycles. On pause or access
    // loss finish synchronously, even when a new destination is still loading.
    fun clear() {
        animation?.cancel()
        current = null
    }

    private fun page(root: View?): View? =
        if (root is LinearLayout) root.getChildAt(root.childCount - 1) else root

    fun mount(root: View, route: PageRoute?, active: Boolean, recolor: Boolean = false) {
        val previous = current
        clear()
        current = route
        val before = page(stage.getChildAt(0))
        val after = page(root) ?: root
        val animate = before != null && before.isLaidOut && route != null &&
            route.animateFrom(previous, active && ValueAnimator.areAnimatorsEnabled(), recolor)

        if (animate) {
            // The overlay has no hit testing. Move only the scroll body there
            // before replacing its parent, preserving its viewport and offset.
            before.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            stage.overlay.add(before)
        }
        stage.removeAllViews()
        val fill = ViewGroup.LayoutParams.MATCH_PARENT
        stage.addView(root, fill, fill)
        if (!animate) return
        val lift = if (recolor) 0f else LIFT_DP * stage.resources.displayMetrics.density
        after.alpha = 0f
        after.translationY = lift
        val animator = ValueAnimator.ofFloat(0f, 1f)
        animation = animator
        animator.duration = DURATION
        animator.addUpdateListener {
            val progress = it.animatedValue as Float
            before.alpha = 1f - progress
            before.translationY = -lift * progress
            after.alpha = progress
            after.translationY = lift * (1f - progress)
        }
        animator.addListener(object : AnimatorListenerAdapter() {
            override fun onAnimationEnd(anim: Animator) {
                stage.overlay.remove(before)
                after.alpha = 1f
                after.translationY = 0f
                animation = null
            }
        })
        animator.start()
    }
}
