# The live message can show a panel that opens with a tap

- The picture in the live message can now show a list, menu or panel that you open with a tap.
- An update you can see no longer goes out without its picture by accident.

Use: Nothing to do. Look at the next live message.
Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1200

## Technical details

After PR 1188 four visible changes went live: one had the right picture. The History list of marks needs two taps, so its picture showed the page behind it. It counted as changed only because one line of text was drawn a part of a pixel to the side. The image button in Mark mode had no picture, because its entry named Edit mode and the job only warned.

`Screens:` takes buttons to tap (`> 2 marks > History`) and `, nothing to see`. The job fails when the page looks the same and the line does not say so. It compares what a person sees, not bytes, and against the first parent of the merge, not the event's base commit.

Screens: /draft/sample mark mode > 2 marks > History, nothing to see
