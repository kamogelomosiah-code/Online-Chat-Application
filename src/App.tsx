/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import OwnerApp from './OwnerApp';
import VisitorChat from './VisitorChat';

/**
 * Two faces of the same site:
 *  - `/`       visitors start a conversation with the site owner
 *  - `/admin`  the owner signs in and answers everyone from one inbox
 */
export default function App() {
  const path = window.location.pathname.replace(/\/+$/, '');
  const isOwner = path.endsWith('/admin') || window.location.hash === '#admin';
  return isOwner ? <OwnerApp /> : <VisitorChat />;
}
