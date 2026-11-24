# Tasklist

Add an option to remove the timer from each task once it has been added.
Add a "stop" option along with the pause that stops the countdown and resets the timer to the inital value.
When "pause" is pressed, it needs to not modify the initial value within the selection boxes, to allow for easy reset.
On task creation, the add timer checkbox should have an option to set the time before hitting add task.
All the buttons get greyed out and are non responisve while communicating with firebase - stop that.

Everything on this page needs to update the user facing window immedietly, instead of waiting for the confirmation from firestore.

The account deletion pathway currently leaves a permant marker at the top level of the firestore database, I would much prefer if that wasn't there.

I'm not sure if the sidebar is supposed to start open or closed at this point, but I think it's still doing the wrong thing.