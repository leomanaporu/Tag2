export default function HelpView() {
  return (
    <div className="stack">
      <div>
        <h2>Help & Workflows</h2>
        <p className="muted">A guide to the main TaskIT processes. Menu items and controls depend on your account role.</p>
      </div>
      <div className="card">
        <h3>1. Sign in and access your company</h3>
        <ol>
          <li>Sign in using the email and password issued for your account.</li>
          <li>A worker creates an account using the registration serial for their company. A company admin reviews and approves the request before the worker can sign in.</li>
          <li>A new company admin may need to replace a temporary password before continuing. Superusers must confirm their password again before opening protected controls.</li>
        </ol>
      </div>
      <div className="card">
        <h3>2. Review the Dashboard</h3>
        <p>The Dashboard summarizes open and overdue work, finished jobs, revenue where permitted, and today’s assigned work. Today’s assignment list shows the worker or company admin, customer/company, task fee, location, time, and status. A worker only sees their own assignments and billing values may be hidden by their account permissions.</p>
      </div>
      <div className="card">
        <h3>3. Create and complete a task</h3>
        <ol>
          <li>Open <strong>Tasks</strong> and choose <strong>New Task</strong>. Add the work date, customer, location, fee, and optional assignee, time, priority, and notes.</li>
          <li>Open a job from its customer name to see its work order, update details, track time, add work notes or photos, manage parts, and collect a customer signature.</li>
          <li>Use one of the three task statuses: <strong>In Action</strong> for active work, <strong>Cancelled</strong> for a stopped job, or <strong>Finished</strong> when the work is done.</li>
          <li>Cancelled and Finished jobs leave the active Tasks page. Use the dedicated <strong>Cancelled Jobs</strong> and <strong>Finished Jobs</strong> buttons to open their separate pages.</li>
          <li>Task rows are numbered from 1 within each page. The Time column follows Date; an empty time means no scheduled start/end was entered.</li>
        </ol>
      </div>
      <div className="card">
        <h3>4. Work with customers, expenses, and your team</h3>
        <ul>
          <li><strong>Expenses</strong> records equipment and supplies, including quantities and cost information.</li>
          <li><strong>Team</strong> shows company accounts and, for authorized admins, worker approvals and password reset requests.</li>
          <li><strong>Settings</strong> contains account security and the controls allowed for your role.</li>
        </ul>
      </div>
      <div className="card">
        <h3>5. Report a problem or recommend a change</h3>
        <p>Open <strong>Report</strong>, choose Bug or Suggestion, enter a short subject and useful details, then submit. Include the steps that led to a bug and what you expected to happen. Do not include passwords, entrance codes, or private customer credentials. Company admins and superusers can review submissions from their company; workers can see their own submissions.</p>
      </div>
      <div className="card">
        <h3>6. Superuser database and usage tools</h3>
        <p>Only the superuser sees <strong>Database</strong> in the right side of the navigation. After recent password confirmation, the page provides SQLite table browsing, a SQL console, a safe database backup, and aggregate usage counts such as page views, logins, company accounts, and online sessions. An account is counted online when it has made an authenticated request within the last 10 minutes.</p>
      </div>
      <div className="card">
        <h3>Search shortcut</h3>
        <p>Press <strong>Ctrl+F</strong> (or <strong>⌘F</strong> on Mac) to open TaskIT’s search for tasks, customers, addresses, and workers.</p>
      </div>
      <div className="card">
        <h3>User story: from a new work order to a finished job</h3>
        <p>A company admin signs in and checks today’s assignments on the Dashboard. They open Tasks, create a job for a customer, enter the service location and task fee, set a date and time, and assign an available worker. The worker signs in, opens the job from Tasks, checks the customer and location, and starts the time tracker when work begins. During the visit, the worker records progress, adds any relevant photos or parts, and keeps the job marked In Action. After the work is complete, the worker records the final details, clocks out, and changes the status to Finished. The job moves to Finished Jobs so the active task list stays focused on ongoing work. If the assignment cannot proceed, the user marks it Cancelled and it moves to Cancelled Jobs instead. The admin can then review the finished job and fee, while either user can send a Report if the workflow needs correction or improvement.</p>
      </div>
    </div>
  )
}
