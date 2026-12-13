import pc from 'picocolors';

export const MEMMIX_CONTACT = {
  author: 'Raghav Singla',
  github: 'https://github.com/RaghavOG',
  repository: 'https://github.com/RaghavOG/Memmix',
  email: '04raghavsingla28@gmail.com',
  issues: 'https://github.com/RaghavOG/Memmix/issues',
};

export function runContact(opts: { json?: boolean }): void {
  if (opts.json) {
    console.log(JSON.stringify(MEMMIX_CONTACT, null, 2));
    return;
  }

  console.log(pc.bold('\nMemmix Contact & Maintainer Info\n'));
  console.log(`Author:     ${pc.cyan(MEMMIX_CONTACT.author)}`);
  console.log(`GitHub:     ${pc.cyan(MEMMIX_CONTACT.github)}`);
  console.log(`Repository: ${pc.cyan(MEMMIX_CONTACT.repository)}`);
  console.log(`Email:      ${pc.cyan(MEMMIX_CONTACT.email)}`);
  console.log(`Issues:     ${pc.dim(MEMMIX_CONTACT.issues)}`);
  console.log('');
}
