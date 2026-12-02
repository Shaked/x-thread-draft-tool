# Carousel copy and remove buttons are icons

- Copy image and Remove image on a picture are now icon buttons, not text buttons, and the picture stays clear.
- Copy image shows a check icon for two seconds after a copy.

Screenshot: ![Carousel with icon buttons over the picture, 390 px](img/20261202-180000-carousel-icon-buttons.png)

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/703

## Technical details

ImageCarousel.jsx and ImageCarousel.css: IconButton copy and trash (danger tone) over the picture; accessible names unchanged; e2e check that both fit in 96 px at 390 px.
