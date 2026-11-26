# Tasklist

The account deletion pathway currently leaves a permant marker at the top level of the firestore database, I would much prefer if that wasn't there.

Firebase might redirect a newly registered user to main.html before updateProfile() finishes saving their display name

Disable switchin login/signup tabs while authenctication is processing to prevent users from switching forms mid-request.

Add validation for display names (don't allow blank / only spaces)