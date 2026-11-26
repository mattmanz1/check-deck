# Tasklist

Add an option to remove the timer from each task once it has been added.
On task creation, the add timer checkbox should have an option to set the time before hitting add task.
All the buttons get greyed out and are non responisve while communicating with firebase - stop that.
Everything on this page needs to update the user facing window immedietly, instead of waiting for the confirmation from firestore.
Change the start / pause buttons into one button that either says start, pause, or resume, depending on the current state of the timer. 

The account deletion pathway currently leaves a permant marker at the top level of the firestore database, I would much prefer if that wasn't there.

Firebase could might redirect a newly registered user to main.html before updateProfile() finishes saving their display name

Disable switchin login/signup tabs while authenctication is processing to prevent users from switching forms mid-request.

Add validation for display names (don't allow blank / only spaces)