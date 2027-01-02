//! 전역 할당자를 바꾸므로 테스트를 이 파일에 하나만 둔다.
use sim_core::duel::{button, DuelConfig};
use sim_core::duel_net::{Session, MAX_PACKET};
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
fn ticks_rollback_and_packets_do_not_allocate() {
    let cfg = Arc::new(DuelConfig::builtin());
    let mut peers = [0, 1].map(|i| Session::new(cfg.clone(), i));
    // 상대에게 5프레임 늦게 도착하는 패킷
    let mut wire = [[([0u8; MAX_PACKET], 0usize); 5]; 2];
    let before = COUNT.with(Cell::get);
    assert!(before > 0, "카운터가 동작하는지 확인");
    for n in 0..20_000usize {
        for i in [0, 1] {
            let b = (n / (7 + i) * 2_654_435_761) as u16 & button::ALL;
            peers[i].advance(b);
            let slot = &mut wire[1 - i][n % 5];
            slot.1 = peers[i].write_packet(&mut slot.0);
        }
        for i in [0, 1] {
            let (data, len) = &wire[i][(n + 1) % 5];
            peers[i].receive(&data[..*len]);
        }
    }
    let after = COUNT.with(Cell::get);
    assert!(peers[0].redone > 1000);
    assert_eq!(after - before, 0);
}
