import { redirect } from 'next/navigation';

export default function AuthorityIndexPage() {
  redirect('/authority/pending');
}
