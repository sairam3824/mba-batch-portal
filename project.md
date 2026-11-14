# Critical Product Requirement: Batch-Based Schedule Management

This is a batch-wide academic and placement information portal, NOT a personal assignment management system, student task manager or college ERP.

The application is designed for an entire MBA batch.

## 1. Core Modules

The application must have four primary sections:

1. Class Timetable
2. Important Dates
3. Placement Committee
4. Announcements

## 2. Class Timetable

The timetable is centrally managed by authorized admins.

Students can only view the published timetable.

Admins must be able to:
- Add new classes.
- Edit existing classes.
- Remove cancelled classes.
- Reschedule classes.
- Change classroom or venue.
- Change faculty information.
- Add special classes.
- Add or remove recurring classes.
- Add special academic activities associated with a class.

Every class must support the following fields:

- Course name.
- Course code.
- Faculty.
- Date.
- Start time.
- End time.
- Venue.
- Class type.
- Additional notes.
- Activity type (optional).
- Activity description (optional).

### Class activity highlighting

A class may have an associated academic activity.

Supported activity types:

- Quiz.
- Assignment.
- Case Study.
- Presentation.
- Group Discussion.
- Project Evaluation.
- Guest Lecture.
- Workshop.
- Other.

If an activity is associated with a class, visually highlight the class in the timetable.

Examples:

- Quiz: Yellow/orange highlight with a prominent QUIZ badge.
- Assignment: Blue highlight with an ASSIGNMENT badge.
- Case Study: Purple highlight with a CASE STUDY badge.
- Presentation: Teal highlight with a PRESENTATION badge.

Regular classes should have a neutral appearance.

The activity label must be visible without opening the class details.

Clicking a class should display complete information, including its activity description and instructions.

## 3. Important Dates

This section is extremely important.

Create a centralized Important Dates calendar and timeline.

It must contain:
- Quiz dates.
- Assignment submission dates.
- Case study dates.
- Presentation dates.
- Examination dates.
- Registration deadlines.
- Simulation opening and closing dates.
- Academic holidays.
- Special lectures.
- Other important batch-wide dates.

### Automatic synchronization

Whenever an admin creates or edits a class with an associated activity, the corresponding activity must automatically appear in Important Dates.

For example:

An admin creates:

Course: Statistics & Basic Econometrics
Course Code: G505
Class Date: 20 November
Time: 09:00–09:50
Activity: Quiz
Description: Quiz on Hypothesis Testing.

Expected result:

1. The class appears in the timetable.
2. The class is highlighted with a QUIZ badge.
3. An entry automatically appears in Important Dates.
4. The Important Dates entry links to the original class.
5. If the admin changes the date, both the timetable and Important Dates update.
6. If the class or activity is cancelled, the corresponding Important Dates entry is updated or removed.

Do not create duplicate entries for the same class activity.

Important Dates should also support standalone events that are not associated with any class, such as examination schedules and registration deadlines.

### Important Dates display

Provide:
- Calendar view.
- Chronological timeline.
- List view.
- Category filters.
- Course filters.
- Date filters.

Show event title, date, time, course, category and description.

Use clear visual indicators for different activity types.

## 4. Placement Committee

Maintain a completely separate Placement Committee module.

It should include:
- Committee meeting schedules.
- Company sessions.
- Placement guidance sessions.
- Recruiter meetings.
- Internal coordination meetings.
- Important placement deadlines.
- Placement announcements.

Placement admins should be able to create, edit, reschedule and remove events.

Students should see only placement events explicitly published for batch-wide visibility.

Committee-only internal events and confidential information must remain restricted to authorized committee members.

## 5. Admin Management

Create separate permissions:

- Super Admin.
- Academic Admin.
- Placement Admin.
- Regular Student.

Academic admins can manage:
- Class timetable.
- Academic activities.
- Important academic dates.
- Academic announcements.

Placement admins can manage:
- Placement schedules.
- Committee activities.
- Placement announcements.

Super admins can manage everything, including users and permissions.

Regular students have read-only access to batch information.

Do not provide students with personal assignment creation, personal due-date tracking, assignment completion checklists or individual task management.

## 6. Important Functional Rules

- Class schedules must be stored centrally.
- Changes must immediately reflect in student dashboards.
- Activity-associated classes must be highlighted.
- Class activities must automatically synchronize with Important Dates.
- Standalone important dates must also be supported.
- Cancelled classes must be clearly marked or removed according to admin action.
- Prevent duplicate activity entries.
- Maintain event modification history.
- Use Asia/Kolkata as the default timezone.
- Only authorized admins can modify shared batch information.

## 7. Dashboard

The student dashboard should prioritize:

1. Today's classes.
2. Upcoming classes.
3. Highlighted academic activities.
4. Upcoming important dates.
5. Placement committee schedules.
6. Recent batch announcements.

Avoid unnecessary widgets, personal task management and irrelevant analytics.

The goal is to help a student answer four questions immediately:

- What classes do I have today?
- Is there a quiz, assignment or case study in any upcoming class?
- What important academic dates are approaching?
- What placement activities are scheduled?

Keep the interface clean, minimal, responsive and mobile-first.