//! 전역 할당자를 바꾸므로 테스트를 이 파일에 하나만 둔다.
use sim_core::{scripted::full_dps_action, Config, Outcome, SimEnv};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::sync::Arc;

thread_local!(static COUNT: Cell<u64> = const { Cell::new(0) });

struct Counting;
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        let _ = COUNT.try_with(|c| c.set(c.get() + 1));
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        System.dealloc(p, l)
    }
}
#[global_allocator]
static A: Counting = Counting;

#[test]
fn step_obs_mask_and_reset_do_not_allocate() {
    let mut e = SimEnv::new(Arc::new(Config::default_adele_hilla()), 0);
    let before = COUNT.with(Cell::get);
    assert!(before > 0, "카운터가 동작하는지 확인");
    let mut sum = 0.0;
    for n in 0..20_000 {
        let a = full_dps_action(&e);
        e.step(a);
        sum += e.obs()[0];
        if e.outcome != Outcome::Running {
            e.reset(n);
        }
    }
    let after = COUNT.with(Cell::get);
    assert!(sum.is_finite());
    assert_eq!(after - before, 0);
}
