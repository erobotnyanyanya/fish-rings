import {readFileSync,writeFileSync,copyFileSync,constants,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

// Freeze the standalone installation's transitive dependencies for delivery.
// Verify every prepared byte before adding the lock; never reseal a changed
// source tree as if it were the package that was originally prepared.
if(!process.argv[2])throw Error('Pass a newly prepared and installed package directory');
const root=resolve(process.argv[2]),path=join(root,'PACKAGE-MANIFEST.json');
const old=readFileSync(path),manifest=JSON.parse(old),sha=b=>createHash('sha256').update(b).digest('hex');
assert.ok(['DSH-FISH-RINGS-P0-11','DSH-FISH-RINGS-P0-11-R1','DSH-FISH-RINGS-P0-11-R2','DSH-FISH-RINGS-P0-11-R3','DSH-FISH-RINGS-P0-12','DSH-FISH-RINGS-P0-13','DSH-FISH-RINGS-P0-14','DSH-FISH-RINGS-P0-15','DSH-FISH-RINGS-P0-16','DSH-FISH-RINGS-P0-17','DSH-FISH-RINGS-P0-18','DSH-FISH-RINGS-P0-19','DSH-FISH-RINGS-P0-20','DSH-FISH-RINGS-P0-21','DSH-FISH-RINGS-P0-23','DSH-FISH-RINGS-P0-24','DSH-FISH-RINGS-P0-25','DSH-FISH-RINGS-P0-26','DSH-FISH-RINGS-P0-27','DSH-FISH-RINGS-P0-28','DSH-FISH-RINGS-P0-29','DSH-FISH-RINGS-P0-30','DSH-FISH-RINGS-P0-31','DSH-FISH-RINGS-P0-32','DSH-FISH-RINGS-P0-33','DSH-FISH-RINGS-P0-34','DSH-FISH-RINGS-P0-35','DSH-FISH-RINGS-P0-36','DSH-FISH-RINGS-P0-37','DSH-FISH-RINGS-P0-38','DSH-FISH-RINGS-P0-39','DSH-FISH-RINGS-P0-40','DSH-FISH-RINGS-P0-41','DSH-FISH-RINGS-P0-42','DSH-FISH-RINGS-P0-43','DSH-FISH-RINGS-P0-44','DSH-FISH-RINGS-P0-45','DSH-FISH-RINGS-P0-46','DSH-FISH-RINGS-P0-47','DSH-FISH-RINGS-P0-48','DSH-FISH-RINGS-P0-49','DSH-FISH-RINGS-P0-50','DSH-FISH-RINGS-P0-51','DSH-FISH-RINGS-P0-52','DSH-FISH-RINGS-P0-53','DSH-FISH-RINGS-P0-54','DSH-FISH-RINGS-P0-55','DSH-FISH-RINGS-P0-56','DSH-FISH-RINGS-P0-57','DSH-FISH-RINGS-P0-58','DSH-FISH-RINGS-P0-60','DSH-FISH-RINGS-P0-61','DSH-FISH-RINGS-P0-62','DSH-FISH-RINGS-P0-63','DSH-FISH-RINGS-P0-64','DSH-FISH-RINGS-P0-65','DSH-FISH-RINGS-P0-66','DSH-FISH-RINGS-P0-67','DSH-FISH-RINGS-P0-68','DSH-FISH-RINGS-P0-68-R1','DSH-FISH-RINGS-P0-69','DSH-FISH-RINGS-P0-69-R1','DSH-FISH-RINGS-P0-70','DSH-FISH-RINGS-P0-71','DSH-FISH-RINGS-P0-71-R1','DSH-FISH-RINGS-P0-72','DSH-FISH-RINGS-P0-72-R1','DSH-FISH-RINGS-P0-73','DSH-FISH-RINGS-P0-74','DSH-FISH-RINGS-P0-75','DSH-FISH-RINGS-P0-76','DSH-FISH-RINGS-P0-77','DSH-FISH-RINGS-P0-80','DSH-FISH-RINGS-P0-82','DSH-FISH-RINGS-P0-83','DSH-FISH-RINGS-P0-86'].includes(manifest.label));
assert.ok(!manifest.dependencyLock,'Package already sealed');
assert.ok(!existsSync(join(root,'npm-shrinkwrap.json')),'Do not overwrite a dependency seal');
for(const f of manifest.files)assert.equal(sha(readFileSync(join(root,f.path))),f.sha256,f.path);
const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
const lock=JSON.parse(readFileSync(join(root,'package-lock.json'),'utf8'));
assert.deepEqual(lock.packages[''].dependencies,pkg.dependencies);
assert.deepEqual(lock.packages[''].peerDependencies,pkg.peerDependencies);
assert.deepEqual(lock.packages[''].devDependencies,pkg.devDependencies);
assert.equal(lock.lockfileVersion,3);
copyFileSync(join(root,'package-lock.json'),join(root,'npm-shrinkwrap.json'),constants.COPYFILE_EXCL);
writeFileSync(join(root,'PACKAGE-MANIFEST.preinstall.json'),old,{flag:'wx'});
pkg.files.push('npm-shrinkwrap.json');
writeFileSync(join(root,'package.json'),JSON.stringify(pkg,null,2)+'\n');
manifest.preinstallManifestSha256=sha(old);
manifest.dependencyLock='npm-shrinkwrap.json';
const files=[...manifest.files.map(f=>f.path),'npm-shrinkwrap.json'].sort();
manifest.files=files.map(file=>({path:file,sha256:sha(readFileSync(join(root,file)))}));
writeFileSync(path,JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({root,files:manifest.files.length,manifestSha256:sha(readFileSync(path)),dependencyLock:manifest.dependencyLock}));
